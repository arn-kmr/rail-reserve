const express = require("express");
const helmet = require("helmet");
const logger = require("./config/logger");
const prisma = require("./config/prisma");
const RedisClient = require("./config/redis");
const { startOutbox } = require("./events/outbox");
const rabbit = require("./events/rabbit");
const errorHandler = require("./middlewares/error.middleware");
const { reqLogger } = require("./middlewares/req.middleware");
const bookingRoutes = require("./routes/booking.routes");
const bookingService = require("./services/booking.service");
const { every } = require("./utils/every");
const { startServer } = require("./utils/startServer");

const app = express();

app.use(helmet());
app.use(reqLogger);
app.use(express.json({ limit: "50kb" }));

app.get("/health", (req, res) => {
  res.status(200).json({ message: "ok" });
});

app.use(bookingRoutes);
app.use(errorHandler);

const handlePaymentEvent = async ({ type, data }) => {
  if (type === "payment.succeeded") await bookingService.confirmBooking(data);
  if (type === "payment.failed") await bookingService.failBooking(data);
};

const main = async () => {
  await RedisClient.connect();
  await rabbit.start({
    queue: "booking.payment-events",
    handler: handlePaymentEvent,
  });
  startOutbox();
  every(5000, "expiry sweep", bookingService.expireBookings);
  startServer(app, async () => {
    await rabbit.close();
    await prisma.$disconnect();
  });
};

main().catch((error) => {
  logger.error(`Startup failed: ${error.message}`);
  process.exit(1);
});
