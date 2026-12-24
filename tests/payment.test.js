const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const h = require("./helpers");

before(h.connect);
after(h.disconnect);

const newBooking = async () => {
  const user = h.newUser();
  const journey = await h.freeSeat();
  const booking = await h.book(user, journey);
  assert.equal(booking.status, 201);
  return { user, journey, ...booking.data };
};

test("retrying a payment 30 times at once charges only once", async () => {
  const booking = await newBooking();
  const results = await Promise.all(
    Array.from({ length: 30 }, () =>
      h.pay(booking.user, booking.id, { key: "same-key" }),
    ),
  );
  assert.ok(results.every((r) => r.status === 200));
  assert.ok(results.every((r) => r.data.status === "SUCCEEDED"));
  assert.equal(new Set(results.map((r) => r.data.id)).size, 1);

  const { rows } = await h.paymentDb.query(
    `SELECT c.* FROM "ProviderCharge" c JOIN "Payment" p ON p.id = c.reference
     WHERE p."bookingId" = $1`,
    [booking.id],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amountPaise, booking.amountPaise);

  const events = await h.paymentDb.query(
    `SELECT id FROM "OutboxEvent" WHERE payload->>'bookingId' = $1`,
    [booking.id],
  );
  assert.equal(events.rows.length, 1);

  // Retrying after confirmation still returns the original result.
  await h.waitForStatus(booking.id, "CONFIRMED");
  const late = await h.pay(booking.user, booking.id, { key: "same-key" });
  assert.equal(late.data.id, results[0].data.id);
});

test("different keys cannot pay for the same booking twice", async () => {
  const booking = await newBooking();
  const results = await Promise.all(
    Array.from({ length: 10 }, () => h.pay(booking.user, booking.id)),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 9);
});

test("a key cannot be reused for another booking", async () => {
  const first = await newBooking();
  await h.pay(first.user, first.id, { key: "k1" });
  const second = await h.book(first.user, await h.freeSeat());
  const reused = await h.pay(first.user, second.data.id, { key: "k1" });
  assert.equal(reused.status, 422);
});

test("users cannot see, pay for or cancel someone else's booking", async () => {
  const booking = await newBooking();
  const other = h.newUser();
  const url = `/api/bookings/${booking.id}`;
  assert.equal((await h.api("GET", url, { token: other })).status, 404);
  assert.equal((await h.pay(other, booking.id)).status, 404);
  assert.equal(
    (await h.api("POST", `${url}/cancel`, { token: other })).status,
    404,
  );
});

test("a failed payment releases the seat for the next user", async () => {
  const booking = await newBooking();
  const payment = await h.pay(booking.user, booking.id, {
    cardToken: "tok_fail",
  });
  assert.equal(payment.data.status, "FAILED");
  await h.waitForStatus(booking.id, "FAILED");
  const next = await h.waitFor(async () => {
    const result = await h.book(h.newUser(), booking.journey);
    return result.status === 201 && result;
  }, "seat to be released");
  assert.equal(next.data.status, "PENDING");
});

test("cancelling a confirmed booking refunds it and frees the seat", async () => {
  const booking = await newBooking();
  await h.pay(booking.user, booking.id);
  await h.waitForStatus(booking.id, "CONFIRMED");

  const cancelled = await h.api("POST", `/api/bookings/${booking.id}/cancel`, {
    token: booking.user,
  });
  assert.equal(cancelled.data.status, "CANCELLED");
  await h.waitFor(
    async () => (await h.paymentStatus(booking.id)) === "REFUNDED",
    "refund",
  );
  assert.equal((await h.book(h.newUser(), booking.journey)).status, 201);
});
