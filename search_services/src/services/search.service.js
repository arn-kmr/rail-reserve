const { config } = require("../config");
const logger = require("../config/logger");
const prisma = require("../config/prisma");
const { cached } = require("../utils/cache");
const { BadRequestError, NotFoundError } = require("../utils/error");
const { internalGet } = require("../utils/internalClient");
const { addDays, buildTrip } = require("./trip");

const listStations = () =>
  cached("search:stations", config.ROUTE_CACHE_SECONDS, () =>
    prisma.station.findMany({ orderBy: { name: "asc" } }),
  );

const getTrain = async (trainId) => {
  const train = await cached(
    `search:train:${trainId}`,
    config.ROUTE_CACHE_SECONDS,
    () =>
      prisma.train.findUnique({
        where: { id: trainId },
        include: {
          stops: { orderBy: { sequence: "asc" } },
          coaches: { orderBy: { code: "asc" } },
        },
      }),
  );
  if (!train) throw new NotFoundError("Train not found", "TRAIN_NOT_FOUND");
  return train;
};

const trainIdsBetween = (from, to) =>
  cached(`search:route:${from}:${to}`, config.ROUTE_CACHE_SECONDS, async () => {
    const trains = await prisma.train.findMany({
      where: {
        AND: [
          { stops: { some: { stationCode: from } } },
          { stops: { some: { stationCode: to } } },
        ],
      },
      select: { id: true },
    });
    return trains.map((train) => train.id);
  });

const checkDate = (date) => {
  const today = new Date(Date.now() + 5.5 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  if (date < today || date > addDays(today, config.ADVANCE_BOOKING_DAYS)) {
    throw new BadRequestError(
      `date must be within the next ${config.ADVANCE_BOOKING_DAYS} days`,
      "INVALID_DATE",
    );
  }
};

const hasDeparted = (trip) => new Date(trip.departureAt) <= new Date();

const getTrip = async (trainId, { from, to, date }) => {
  checkDate(date);
  const trip = buildTrip(await getTrain(trainId), from, to, date);
  if (!trip || hasDeparted(trip)) {
    throw new NotFoundError(
      "This train does not run between those stations on that date",
      "TRIP_NOT_FOUND",
    );
  }
  return trip;
};

// The booking service owns seat state; this is a short-lived cached copy.
// It may be a few seconds old, which is fine: holding a seat re-checks it.
const getTakenSeats = ({ trainId, runDate, fromSeq, toSeq }) =>
  cached(
    `search:taken:${trainId}:${runDate}:${fromSeq}:${toSeq}`,
    config.SEAT_CACHE_SECONDS,
    () => {
      const query = new URLSearchParams({ trainId, runDate, fromSeq, toSeq });
      return internalGet(
        `${config.BOOKING_SERVICE_URL}/internal/taken-seats?${query}`,
      );
    },
  );

// Adds up seats per class; counts are null when availability is unknown.
const summariseClasses = (trip, takenSeats) => {
  const classes = {};
  for (const coach of trip.coaches) {
    const entry = (classes[coach.classType] ??= {
      classType: coach.classType,
      farePaise: coach.farePaise,
      totalSeats: 0,
      availableSeats: takenSeats ? 0 : null,
    });
    entry.totalSeats += coach.seatCount;
    if (takenSeats) {
      const taken = takenSeats.filter((seat) =>
        seat.startsWith(`${coach.code}-`),
      ).length;
      entry.availableSeats += coach.seatCount - taken;
    }
  }
  return Object.values(classes);
};

const searchTrains = async ({ from, to, date }) => {
  checkDate(date);
  const trains = await Promise.all(
    (await trainIdsBetween(from, to)).map(getTrain),
  );
  const trips = trains
    .map((train) => buildTrip(train, from, to, date))
    .filter((trip) => trip && !hasDeparted(trip));

  return Promise.all(
    trips.map(async (trip) => {
      const taken = await getTakenSeats(trip).catch((error) => {
        // Still show the timetable if the booking service is down.
        logger.warn(`Availability unknown: ${error.message}`);
        return null;
      });
      const { coaches, fromSeq, toSeq, ...details } = trip;
      return { ...details, classes: summariseClasses(trip, taken) };
    }),
  );
};

const getSeatMap = async (trainId, journey) => {
  const trip = await getTrip(trainId, journey);
  const taken = new Set(await getTakenSeats(trip));
  const { fromSeq, toSeq, coaches, ...details } = trip;
  return {
    ...details,
    coaches: coaches.map((coach) => ({
      code: coach.code,
      classType: coach.classType,
      farePaise: coach.farePaise,
      seats: Array.from({ length: coach.seatCount }, (_, index) => {
        const seat = `${coach.code}-${index + 1}`;
        return { seat, available: !taken.has(seat) };
      }),
    })),
  };
};

module.exports = { listStations, getTrain, getTrip, searchTrains, getSeatMap };
