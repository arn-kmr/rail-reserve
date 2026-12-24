const express = require("express");
const helmet = require("helmet");
const logger = require("./config/logger");
const prisma = require("./config/prisma");
const { startOutbox } = require("./events/outbox");
const rabbit = require("./events/rabbit");
const errorHandler = require("./middlewares/error.middleware");
const { reqLogger } = require("./middlewares/req.middleware");
const paymentRoutes = require("./routes/payment.routes");
const paymentService = require("./services/payment.service");
const { every } = require("./utils/every");
const { startServer } = require("./utils/startServer");

const app = express();

app.use(helmet());
app.use(reqLogger);
app.use(express.json({ limit: "50kb" }));

app.get("/health", (req, res) => {
  res.status(200).json({ message: "ok" });
});

app.use("/api/payments", paymentRoutes);
app.use(errorHandler);

const main = async () => {
  await rabbit.start({
    // booking.rejected and booking.cancelled both mean: give the money back.
    queue: "payment.booking-events",
    handler: ({ data }) => paymentService.refundPayment(data),
  });
  startOutbox();
  every(15000, "stuck payments", paymentService.resumeStuckPayments);
  startServer(app, async () => {
    await rabbit.close();
    await prisma.$disconnect();
  });
};

main().catch((error) => {
  logger.error(`Startup failed: ${error.message}`);
  process.exit(1);
});
