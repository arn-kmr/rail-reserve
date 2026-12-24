const { config } = require("../config");
const logger = require("../config/logger");
const prisma = require("../config/prisma");
const { addEvent } = require("../events/outbox");
const {
  ConflictError,
  NotFoundError,
  UnprocessableError,
} = require("../utils/error");
const { internalGet } = require("../utils/internalClient");
const provider = require("./mockProvider");

const findByKey = (userId, idempotencyKey) =>
  prisma.payment.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });

// Charges a PROCESSING payment and records the result. Safe to run twice, even
// at the same time: the provider dedupes on the payment id, and only the call
// that moves the row out of PROCESSING writes the event.
const settle = async (payment) => {
  const { succeeded } = await provider.charge({
    reference: payment.id,
    amountPaise: payment.amountPaise,
    cardToken: payment.cardToken,
  });

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: "PROCESSING" },
      data: { status: succeeded ? "SUCCEEDED" : "FAILED" },
    });
    if (count === 1) {
      await addEvent(tx, succeeded ? "payment.succeeded" : "payment.failed", {
        paymentId: payment.id,
        bookingId: payment.bookingId,
      });
    }
  });
  return prisma.payment.findUnique({ where: { id: payment.id } });
};

const startPayment = async (userId, idempotencyKey, { bookingId, cardToken }) => {
  // The amount comes from the booking service, never from the client.
  const booking = await internalGet(
    `${config.BOOKING_SERVICE_URL}/internal/bookings/${bookingId}`,
  );
  if (booking.userId !== userId) {
    throw new NotFoundError("Booking not found", "BOOKING_NOT_FOUND");
  }

  // A concurrent retry may have paid already, so look again before refusing.
  const payable =
    booking.status === "PENDING" && new Date(booking.expiresAt) > new Date();
  if (payable) {
    // Unique constraints on (userId, key) and bookingId let one request win.
    await prisma.payment.createMany({
      data: [
        {
          userId,
          bookingId,
          idempotencyKey,
          cardToken,
          amountPaise: booking.amountPaise,
        },
      ],
      skipDuplicates: true,
    });
  }

  const payment = await findByKey(userId, idempotencyKey);
  if (payment) return payment;
  throw payable
    ? new ConflictError(
        "This booking already has a payment with another Idempotency-Key",
        "PAYMENT_EXISTS",
      )
    : new ConflictError("This booking can't be paid for", "BOOKING_NOT_PAYABLE");
};

const pay = async (userId, idempotencyKey, input) => {
  const payment =
    (await findByKey(userId, idempotencyKey)) ||
    (await startPayment(userId, idempotencyKey, input));

  if (
    payment.bookingId !== input.bookingId ||
    payment.cardToken !== input.cardToken
  ) {
    throw new UnprocessableError(
      "Idempotency-Key was already used for a different request",
      "IDEMPOTENCY_KEY_REUSED",
    );
  }
  return payment.status === "PROCESSING" ? settle(payment) : payment;
};

// The booking was cancelled, or paid for but could not be confirmed.
const refundPayment = async ({ paymentId }) => {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new Error(`Unknown payment ${paymentId}`);
  if (payment.status !== "SUCCEEDED") return; // duplicate event
  await provider.refund(payment.id);
  await prisma.payment.updateMany({
    where: { id: payment.id, status: "SUCCEEDED" },
    data: { status: "REFUNDED" },
  });
  logger.info(`Payment ${payment.id} refunded`);
};

// Finishes payments left in PROCESSING by a crash.
const resumeStuckPayments = async () => {
  const stuck = await prisma.payment.findMany({
    where: {
      status: "PROCESSING",
      createdAt: { lt: new Date(Date.now() - 30000) },
    },
    take: 50,
  });
  for (const payment of stuck) await settle(payment);
};

const getPayment = async (userId, id) => {
  const payment = await prisma.payment.findUnique({ where: { id } });
  if (!payment || payment.userId !== userId) {
    throw new NotFoundError("Payment not found", "PAYMENT_NOT_FOUND");
  }
  return payment;
};

module.exports = { pay, refundPayment, resumeStuckPayments, getPayment };
