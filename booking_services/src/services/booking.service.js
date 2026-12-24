const crypto = require("crypto");
const { config } = require("../config");
const logger = require("../config/logger");
const prisma = require("../config/prisma");
const { addEvent } = require("../events/outbox");
const {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} = require("../utils/error");
const { internalGet } = require("../utils/internalClient");
const { holdSeats, listSegments, releaseSeats } = require("./seatHold.service");

const TX_OPTIONS = { maxWait: 10000, timeout: 15000 };

const seatsTaken = () =>
  new ConflictError(
    "One or more of these seats is no longer available",
    "SEAT_UNAVAILABLE",
  );

const isoDay = (date) => date.toISOString().slice(0, 10);

const tripOf = (booking) => ({
  trainId: booking.trainId,
  runDate: isoDay(booking.runDate),
  fromSeq: booking.fromSeq,
  toSeq: booking.toSeq,
  seats: booking.seats.map(({ seat }) => seat),
});

// Best effort: if this fails, the hold still disappears when its TTL ends.
const releaseHold = (booking) =>
  releaseSeats(tripOf(booking), booking.id).catch((error) =>
    logger.warn(`Could not release ${booking.id}: ${error.message}`),
  );

const pricePassengers = (passengers, coaches) =>
  passengers.map(({ name, age, seat }) => {
    const [code, number] = seat.split("-");
    const coach = coaches.find((item) => item.code === code);
    if (!coach || Number(number) > coach.seatCount) {
      throw new BadRequestError(`Seat ${seat} does not exist`, "INVALID_SEAT");
    }
    return {
      seat,
      classType: coach.classType,
      farePaise: coach.farePaise,
      passengerName: name,
      passengerAge: age,
    };
  });

// Step 1: hold the seats in Redis and record a PENDING booking.
const createBooking = async (userId, { trainId, from, to, date, passengers }) => {
  const journey = await internalGet(
    `${config.SEARCH_SERVICE_URL}/internal/trains/${trainId}/trip?` +
      new URLSearchParams({ from, to, date }),
  );
  const seats = pricePassengers(passengers, journey.coaches);
  const trip = {
    trainId,
    runDate: journey.runDate,
    fromSeq: journey.fromSeq,
    toSeq: journey.toSeq,
    seats: seats.map(({ seat }) => seat),
  };

  const id = crypto.randomUUID();
  const held = await holdSeats(trip, id).catch((error) => {
    logger.error(`Seat hold failed: ${error.message}`);
    throw new ServiceUnavailableError("Booking is temporarily unavailable");
  });
  if (!held) throw seatsTaken();

  try {
    // Checked AFTER taking the hold: a buyer who just finished has already
    // committed their SoldSegment rows before letting go of their hold.
    const sold = await prisma.soldSegment.count({
      where: {
        trainId,
        runDate: new Date(trip.runDate),
        seat: { in: trip.seats },
        segment: { gte: trip.fromSeq, lt: trip.toSeq },
      },
    });
    if (sold > 0) throw seatsTaken();

    return await prisma.booking.create({
      data: {
        id,
        userId,
        trainId,
        trainName: journey.trainName,
        runDate: new Date(trip.runDate),
        fromStation: from,
        toStation: to,
        fromSeq: trip.fromSeq,
        toSeq: trip.toSeq,
        departureAt: new Date(journey.departureAt),
        amountPaise: seats.reduce((sum, { farePaise }) => sum + farePaise, 0),
        expiresAt: new Date(Date.now() + config.HOLD_SECONDS * 1000),
        seats: { create: seats },
      },
      include: { seats: true },
    });
  } catch (error) {
    await releaseSeats(trip, id).catch(() => {});
    throw error;
  }
};

// Locks the booking row so payment, expiry and cancellation of the same
// booking are handled strictly one after another.
const lockBooking = async (tx, id) => {
  await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${id} FOR UPDATE`;
  return tx.booking.findUnique({ where: { id }, include: { seats: true } });
};

// Step 2: the payment succeeded, so sell the seats. Safe to call repeatedly.
const confirmBooking = async ({ bookingId, paymentId }) => {
  const booking = await prisma.$transaction(async (tx) => {
    const current = await lockBooking(tx, bookingId);
    if (!current) throw new Error(`Unknown booking ${bookingId}`);
    if (current.status === "CONFIRMED") return current; // duplicate event

    const refund = () => addEvent(tx, "booking.rejected", { bookingId, paymentId });

    // Paid after the booking expired or was cancelled: give the money back.
    if (current.status !== "PENDING") {
      await refund();
      return current;
    }

    // ON CONFLICT DO NOTHING: waits for any competing transaction, then skips
    // rows that already exist. Fewer rows than asked for = seat already sold.
    const rows = listSegments(tripOf(current)).map((segment) => ({
      ...segment,
      trainId: current.trainId,
      runDate: current.runDate,
      bookingId,
    }));
    const { count } = await tx.soldSegment.createMany({
      data: rows,
      skipDuplicates: true,
    });

    if (count < rows.length) {
      await tx.soldSegment.deleteMany({ where: { bookingId } });
      await refund();
      return tx.booking.update({
        where: { id: bookingId },
        data: { status: "REJECTED", paymentId },
        include: { seats: true },
      });
    }

    return tx.booking.update({
      where: { id: bookingId },
      data: {
        status: "CONFIRMED",
        paymentId,
        pnr: String(crypto.randomInt(1e9, 1e10)),
      },
      include: { seats: true },
    });
  }, TX_OPTIONS);

  await releaseHold(booking);
  logger.info(`Booking ${bookingId} is ${booking.status} after payment`);
};

// Moves a booking out of PENDING, if it is still there, and frees its seats.
const closePending = async (bookingId, status) => {
  const { count } = await prisma.booking.updateMany({
    where: { id: bookingId, status: "PENDING" },
    data: { status },
  });
  if (count === 0) return;
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { seats: true },
  });
  await releaseHold(booking);
  logger.info(`Booking ${bookingId} is ${status}, seats released`);
};

const failBooking = ({ bookingId }) => closePending(bookingId, "FAILED");

const expireBookings = async () => {
  const cutoff = new Date(Date.now() - config.HOLD_GRACE_SECONDS * 1000);
  const expired = await prisma.booking.findMany({
    where: { status: "PENDING", expiresAt: { lt: cutoff } },
    select: { id: true },
    take: 100,
  });
  for (const { id } of expired) await closePending(id, "EXPIRED");
};

const cancelBooking = async (userId, bookingId) => {
  const booking = await prisma.$transaction(async (tx) => {
    const current = await lockBooking(tx, bookingId);
    if (!current || current.userId !== userId) throw bookingNotFound();
    if (current.status === "CANCELLED") return current;
    if (!["PENDING", "CONFIRMED"].includes(current.status)) {
      throw new ConflictError(
        `A ${current.status} booking cannot be cancelled`,
        "NOT_CANCELLABLE",
      );
    }
    if (current.departureAt <= new Date()) {
      throw new ConflictError("The train has departed", "ALREADY_DEPARTED");
    }
    if (current.status === "CONFIRMED") {
      await tx.soldSegment.deleteMany({ where: { bookingId } });
      await addEvent(tx, "booking.cancelled", {
        bookingId,
        paymentId: current.paymentId,
      });
    }
    return tx.booking.update({
      where: { id: bookingId },
      data: { status: "CANCELLED" },
      include: { seats: true },
    });
  }, TX_OPTIONS);

  await releaseHold(booking);
  return booking;
};

const bookingNotFound = () =>
  new NotFoundError("Booking not found", "BOOKING_NOT_FOUND");

const getBooking = async (id) => {
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: { seats: true },
  });
  if (!booking) throw bookingNotFound();
  return booking;
};

const getUserBooking = async (userId, id) => {
  const booking = await getBooking(id);
  // Same error as "not found", so other users' booking ids are not revealed.
  if (booking.userId !== userId) throw bookingNotFound();
  return booking;
};

const listUserBookings = (userId) =>
  prisma.booking.findMany({
    where: { userId },
    include: { seats: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

// Seats sold or currently held on any part of the given stretch.
const getTakenSeats = async ({ trainId, runDate, fromSeq, toSeq }) => {
  const day = new Date(runDate);
  const [sold, held] = await Promise.all([
    prisma.soldSegment.findMany({
      where: {
        trainId,
        runDate: day,
        segment: { gte: fromSeq, lt: toSeq },
      },
      distinct: ["seat"],
      select: { seat: true },
    }),
    prisma.bookingSeat.findMany({
      where: {
        booking: {
          trainId,
          runDate: day,
          status: "PENDING",
          fromSeq: { lt: toSeq },
          toSeq: { gt: fromSeq },
        },
      },
      select: { seat: true },
    }),
  ]);
  return [...new Set([...sold, ...held].map(({ seat }) => seat))];
};

module.exports = {
  createBooking,
  confirmBooking,
  failBooking,
  expireBookings,
  cancelBooking,
  getBooking,
  getUserBooking,
  listUserBookings,
  getTakenSeats,
};
