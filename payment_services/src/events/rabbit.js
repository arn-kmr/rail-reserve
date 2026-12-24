const amqp = require("amqplib");
const { config } = require("../config");
const logger = require("../config/logger");

const EXCHANGE = "irctc.events";
const RETRY_DELAY_MS = 5000;
const MAX_ATTEMPTS = 20;

// Both services declare every queue, so an event published before the other
// service has ever started is still stored instead of dropped.
const QUEUES = {
  "booking.payment-events": ["payment.succeeded", "payment.failed"],
  "payment.booking-events": ["booking.rejected", "booking.cancelled"],
};

let connection = null;
let channel = null;
let closing = false;
let consumer = null;

// Main queue --(handler failed)--> .retry --(after 5s)--> main queue again.
// After MAX_ATTEMPTS the message is parked in .dead for a person to inspect.
const declareTopology = async (ch) => {
  await ch.assertExchange(EXCHANGE, "topic", { durable: true });
  for (const [queue, eventTypes] of Object.entries(QUEUES)) {
    await ch.assertQueue(queue, {
      durable: true,
      deadLetterExchange: "",
      deadLetterRoutingKey: `${queue}.retry`,
    });
    await ch.assertQueue(`${queue}.retry`, {
      durable: true,
      messageTtl: RETRY_DELAY_MS,
      deadLetterExchange: "",
      deadLetterRoutingKey: queue,
    });
    await ch.assertQueue(`${queue}.dead`, { durable: true });
    for (const type of eventTypes) await ch.bindQueue(queue, EXCHANGE, type);
  }
};

const handleMessage = async (ch, { queue, handler }, message) => {
  if (!message) return;
  try {
    await handler(JSON.parse(message.content.toString()));
    ch.ack(message);
  } catch (error) {
    // Messages sent by hand, e.g. from the RabbitMQ dashboard, have no headers.
    const failures = (message.properties.headers?.["x-death"] || []).find(
      (death) => death.queue === queue,
    );
    const attempt = (failures ? Number(failures.count) : 0) + 1;
    logger.error(`${queue} attempt ${attempt} failed: ${error.message}`);
    if (attempt >= MAX_ATTEMPTS) {
      ch.sendToQueue(`${queue}.dead`, message.content, { persistent: true });
      ch.ack(message);
    } else {
      ch.nack(message, false, false);
    }
  }
};

const connect = async () => {
  let conn;
  try {
    conn = await amqp.connect(config.RABBITMQ_URL);
    conn.on("error", (error) => logger.error(`RabbitMQ: ${error.message}`));

    const ch = await conn.createConfirmChannel();
    // A broken channel cannot be reused; drop the connection to start afresh.
    ch.on("error", (error) => {
      logger.error(`RabbitMQ channel: ${error.message}`);
      conn.close().catch(() => {});
    });
    await declareTopology(ch);
    if (consumer) {
      await ch.prefetch(10);
      await ch.consume(consumer.queue, (message) => {
        handleMessage(ch, consumer, message).catch((error) =>
          logger.error(`Could not settle message: ${error.message}`),
        );
      });
    }

    conn.on("close", () => {
      channel = null;
      if (!closing) {
        logger.warn("RabbitMQ connection closed, reconnecting");
        setTimeout(connect, 2000);
      }
    });
    connection = conn;
    channel = ch;
    logger.info("Connected to RabbitMQ");
  } catch (error) {
    logger.error(`RabbitMQ connect failed, retrying: ${error.message}`);
    if (conn) conn.close().catch(() => {});
    if (!closing) setTimeout(connect, 2000);
  }
};

const start = (options) => {
  consumer = options;
  return connect();
};

// Resolves only once the broker has confirmed it stored the message.
const publish = async (type, data) => {
  if (!channel) throw new Error("RabbitMQ is not connected");
  const body = Buffer.from(JSON.stringify({ type, data }));
  await new Promise((resolve, reject) => {
    channel.publish(EXCHANGE, type, body, { persistent: true }, (error) =>
      error ? reject(error) : resolve(),
    );
  });
};

const close = async () => {
  closing = true;
  if (connection) await connection.close().catch(() => {});
};

module.exports = { start, publish, close };
