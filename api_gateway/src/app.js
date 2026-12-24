const express = require("express");
const helmet = require("helmet");
const { config } = require("./config");
const { authenticate } = require("./middlewares/auth.middleware");
const { corsMiddleware } = require("./middlewares/cors.middleware");
const errorHandler = require("./middlewares/error.middleware");
const { createLimiter } = require("./middlewares/rateLimit.middleware");
const { reqLogger } = require("./middlewares/req.middleware");
const { proxyTo } = require("./proxy");

const createApp = () => {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);

  app.use(helmet());
  app.use(corsMiddleware);
  app.use(reqLogger);

  app.get("/health", (req, res) => {
    res.status(200).json({ message: "ok" });
  });

  // Public: limited per IP. The auth limit is strict to slow password guessing.
  app.use(
    "/api/auth",
    createLimiter({ name: "auth", limit: config.AUTH_RATE_LIMIT }),
  );
  app.use(
    ["/api/stations", "/api/trains"],
    createLimiter({ name: "search", limit: config.SEARCH_RATE_LIMIT }),
  );
  // Protected: a valid JWT is required, limited per user.
  app.use(
    ["/api/bookings", "/api/payments"],
    authenticate,
    createLimiter({ name: "user", limit: config.USER_RATE_LIMIT, byUser: true }),
  );

  app.use(proxyTo(config.USER_SERVICE_URL, ["/api/auth"]));
  app.use(proxyTo(config.SEARCH_SERVICE_URL, ["/api/stations", "/api/trains"]));
  app.use(proxyTo(config.BOOKING_SERVICE_URL, ["/api/bookings"]));
  app.use(proxyTo(config.PAYMENT_SERVICE_URL, ["/api/payments"]));

  // Anything else, including the services' /internal routes, stops here.
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: "ROUTE_NOT_FOUND",
      message: "Route not found",
    });
  });
  app.use(errorHandler);
  return app;
};

module.exports = { createApp };
