const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const logger = require("./config/logger");
const prisma = require("./config/prisma");
const RedisClient = require("./config/redis");
const errorHandler = require("./middlewares/error.middleware");
const { reqLogger } = require("./middlewares/req.middleware");
const authRoutes = require("./routes/auth.routes");
const { startServer } = require("./utils/startServer");

const app = express();

app.use(helmet());
app.use(reqLogger);
app.use(cookieParser());
app.use(express.json({ limit: "50kb" }));

app.get("/", (req, res) => {
  res.send("User Service is running");
});

app.get("/health", (req, res) => {
  res.status(200).json({ message: "ok" });
});

app.use("/api/auth", authRoutes);
app.use(errorHandler);

const main = async () => {
  await RedisClient.connect();
  startServer(app, () => prisma.$disconnect());
};

main().catch((error) => {
  logger.error(`Startup failed: ${error.message}`);
  process.exit(1);
});
