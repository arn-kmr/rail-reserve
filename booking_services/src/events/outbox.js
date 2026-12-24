const logger = require("../config/logger");
const prisma = require("../config/prisma");
const { every } = require("../utils/every");
const { publish } = require("./rabbit");

// Transactional outbox: an event is saved in the same transaction as the data
// change it describes, then sent from here. A crash can therefore delay an
// event or send it twice, but never lose it. Consumers tolerate duplicates.
const addEvent = (tx, type, payload) =>
  tx.outboxEvent.create({ data: { type, payload } });

const sendPending = async () => {
  const events = await prisma.outboxEvent.findMany({
    where: { sentAt: null },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  for (const event of events) {
    await publish(event.type, event.payload);
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { sentAt: new Date() },
    });
    logger.info(`Published ${event.type} ${JSON.stringify(event.payload)}`);
  }
};

const startOutbox = () => every(500, "outbox", sendPending);

module.exports = { addEvent, startOutbox };
