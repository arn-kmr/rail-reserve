const { createApp } = require("./app");
const logger = require("./config/logger");
const RedisClient = require("./config/redis");
const { startServer } = require("./utils/startServer");

const main = async () => {
  await RedisClient.connect();
  startServer(createApp());
};

main().catch((error) => {
  logger.error(`Startup failed: ${error.message}`);
  process.exit(1);
});
