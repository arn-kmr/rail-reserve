const logger = require("../config/logger");
const { config } = require("../config");

// Starts listening and shuts down cleanly when the container is stopped.
const startServer = (app, onShutdown = async () => {}) => {
  // Node queues only 511 new connections by default and the kernel drops the
  // rest, which makes requests hang when hundreds of users arrive at once.
  const address = { port: Number(config.PORT), backlog: 4096 };
  const server = app.listen(address, (error) => {
    if (error) {
      logger.error(`Error starting server: ${error.message}`);
      process.exit(1);
    }
    logger.info(
      `${config.SERVICE_NAME} is running on http://localhost:${config.PORT}`,
    );
  });

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), 8000).unref();
    server.close(async () => {
      await onShutdown().catch((error) => logger.error(error.message));
      process.exit(0);
    });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
};

module.exports = { startServer };
