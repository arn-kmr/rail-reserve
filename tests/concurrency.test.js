const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const h = require("./helpers");

const REQUESTS = Number(process.env.CONCURRENCY || 500);

before(h.connect);
after(h.disconnect);

const soldTo = async (journey) => {
  const { rows } = await h.bookingDb.query(
    `SELECT DISTINCT s."bookingId" FROM "SoldSegment" s
     JOIN "Booking" b ON b.id = s."bookingId"
     WHERE s."trainId" = $1 AND s.seat = $2
       AND (b."departureAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $3`,
    [journey.trainId, journey.seat, journey.date],
  );
  return rows.map((row) => row.bookingId);
};

test(`${REQUESTS} users booking one seat at once: exactly one gets it`, async (t) => {
  const journey = await h.freeSeat();
  const users = Array.from({ length: REQUESTS }, h.newUser);

  const started = Date.now();
  const results = await Promise.all(users.map((user) => h.book(user, journey)));
  t.diagnostic(`${REQUESTS} requests finished in ${Date.now() - started}ms`);

  const winners = results.filter((result) => result.status === 201);
  const refused = results.filter((r) => r.error === "SEAT_UNAVAILABLE");
  assert.equal(winners.length, 1);
  assert.equal(refused.length, REQUESTS - 1);

  const { id } = winners[0].data;
  await h.pay(users[results.indexOf(winners[0])], id);
  await h.waitForStatus(id, "CONFIRMED");
  assert.deepEqual(await soldTo(journey), [id]);

  // And the seat stays sold for anyone who tries later.
  assert.equal((await h.book(h.newUser(), journey)).error, "SEAT_UNAVAILABLE");
});

test("even if Redis loses every hold, PostgreSQL sells the seat once and refunds the rest", async () => {
  const journey = await h.freeSeat();
  const buyers = [];
  for (let i = 0; i < 20; i++) {
    const user = h.newUser();
    const booking = await h.book(user, journey);
    assert.equal(booking.status, 201);
    buyers.push({ user, id: booking.data.id });

    // Simulate Redis losing the hold, letting the next user in.
    const run = booking.data.runDate.slice(0, 10);
    const keys = [0, 1, 2].map(
      (segment) => `hold:${journey.trainId}:${run}:${journey.seat}:${segment}`,
    );
    assert.equal(await h.redis.del(keys), 3);
  }

  await Promise.all(buyers.map(({ user, id }) => h.pay(user, id)));

  const statuses = await h.waitFor(async () => {
    const all = await Promise.all(buyers.map(({ id }) => h.bookingStatus(id)));
    return !all.includes("PENDING") && all;
  }, "all bookings to settle");
  assert.equal(statuses.filter((s) => s === "CONFIRMED").length, 1);
  assert.equal(statuses.filter((s) => s === "REJECTED").length, 19);

  const winner = buyers[statuses.indexOf("CONFIRMED")];
  assert.deepEqual(await soldTo(journey), [winner.id]);
  for (const { id } of buyers) {
    const expected = id === winner.id ? "SUCCEEDED" : "REFUNDED";
    await h.waitFor(
      async () => (await h.paymentStatus(id)) === expected,
      `payment ${expected}`,
    );
  }
});

test("one seat can be sold for separate stretches, but not overlapping ones", async () => {
  const seat = await h.freeSeat();
  const leg = (from, to) => ({ ...seat, from, to });

  assert.equal((await h.book(h.newUser(), leg("MMCT", "BRC"))).status, 201);
  assert.equal(
    (await h.book(h.newUser(), leg("MMCT", "NDLS"))).error,
    "SEAT_UNAVAILABLE",
  );

  // Boards after midnight, so the boarding date is a day after the run date.
  const nextDay = new Date(Date.parse(seat.date) + 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const later = await h.book(h.newUser(), {
    ...leg("KOTA", "NDLS"),
    date: nextDay,
  });
  assert.equal(later.status, 201);
  assert.equal(later.data.runDate.slice(0, 10), seat.date);
  assert.equal(
    (await h.book(h.newUser(), leg("BRC", "NDLS"))).error,
    "SEAT_UNAVAILABLE",
  );
});
