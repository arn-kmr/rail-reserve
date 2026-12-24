const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const h = require("./helpers");

before(h.connect);
after(h.disconnect);

const holdKey = (booking, seat) =>
  `hold:${booking.trainId}:${booking.runDate.slice(0, 10)}:${seat}:0`;

// Moves the deadline into the past instead of waiting ten minutes.
const expire = (id) =>
  h.bookingDb.query(
    `UPDATE "Booking" SET "expiresAt" = "expiresAt" - interval '1 hour' WHERE id = $1`,
    [id],
  );

test("holds have a TTL, and unpaid bookings expire and free the seat", async () => {
  const user = h.newUser();
  const journey = await h.freeSeat();
  const { data: booking } = await h.book(user, journey);

  const ttl = await h.redis.ttl(holdKey(booking, journey.seat));
  assert.ok(ttl > 0 && ttl <= 630, `unexpected TTL ${ttl}`);

  await expire(booking.id);
  assert.equal((await h.pay(user, booking.id)).error, "BOOKING_NOT_PAYABLE");
  await h.waitForStatus(booking.id, "EXPIRED");
  await h.waitFor(
    async () => !(await h.redis.exists(holdKey(booking, journey.seat))),
    "hold release",
  );
  assert.equal((await h.book(h.newUser(), journey)).status, 201);
});

test("a payment that arrives after expiry is refunded", async () => {
  const user = h.newUser();
  const { data: booking } = await h.book(user, await h.freeSeat());
  await expire(booking.id);
  await h.waitForStatus(booking.id, "EXPIRED");

  // A payment that crashed mid-way before the expiry; the payment service
  // finds it, finishes the charge and publishes payment.succeeded late.
  await h.paymentDb.query(
    `INSERT INTO "Payment" (id, "userId", "bookingId", "idempotencyKey",
       "amountPaise", "cardToken", status, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'crashed', $4, 'tok_success', 'PROCESSING',
       (now() AT TIME ZONE 'UTC') - interval '5 minutes', now() AT TIME ZONE 'UTC')`,
    [crypto.randomUUID(), booking.userId, booking.id, booking.amountPaise],
  );
  await h.waitFor(
    async () => (await h.paymentStatus(booking.id)) === "REFUNDED",
    "late payment refund",
  );
  assert.equal(await h.bookingStatus(booking.id), "EXPIRED");
});
