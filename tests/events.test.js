const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const h = require("./helpers");

before(h.connect);
after(h.disconnect);

// Publishes through RabbitMQ's management API, like the dashboard does.
const publish = async (type, data) => {
  const login = Buffer.from(`admin:${process.env.RABBITMQ_PASSWORD}`);
  const response = await fetch(
    "http://127.0.0.1:15672/api/exchanges/%2F/irctc.events/publish",
    {
      method: "POST",
      headers: { Authorization: `Basic ${login.toString("base64")}` },
      body: JSON.stringify({
        routing_key: type,
        properties: { delivery_mode: 2 },
        payload: JSON.stringify({ type, data }),
        payload_encoding: "string",
      }),
    },
  );
  assert.deepEqual(await response.json(), { routed: true });
};

test("a message that cannot be handled yet is retried until it succeeds", async () => {
  const id = crypto.randomUUID();
  // Fails at first, because this booking does not exist.
  await publish("payment.succeeded", { bookingId: id, paymentId: "test" });
  await new Promise((resolve) => setTimeout(resolve, 1000));

  try {
    // Train 00000 is not a real train, so no real seat is affected.
    await h.bookingDb.query(
      `INSERT INTO "Booking" (id, "userId", "trainId", "trainName", "runDate",
         "fromStation", "toStation", "fromSeq", "toSeq", "departureAt",
         "amountPaise", "expiresAt", "updatedAt")
       VALUES ($1, 'test', '00000', 'Test', '2030-01-01', 'AAA', 'BBB', 0, 1,
         '2030-01-01', 100, '2030-01-01', now())`,
      [id],
    );
    await h.waitForStatus(id, "CONFIRMED");
  } finally {
    await h.bookingDb.query('DELETE FROM "Booking" WHERE id = $1', [id]);
  }
});
