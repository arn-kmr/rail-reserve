require("dotenv").config({ quiet: true });

const required = (name) => {
  if (!process.env[name]) throw new Error(`Missing env variable ${name}`);
  return process.env[name];
};

const config = {
  SERVICE_NAME: require("../../package.json").name,
  PORT: process.env.PORT || 3000,
  NODE_ENV: process.env.NODE_ENV || "development",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  REDIS_URL: process.env.REDIS_URL || "redis://localhost:6379",
  JWT_SECRET: required("JWT_SECRET"),
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "http://localhost:3000",
  // Number of reverse proxies in front of the gateway (0 = none). Needed so
  // rate limits see the real client IP when deployed behind a load balancer.
  TRUST_PROXY: Number(process.env.TRUST_PROXY || 0),
  USER_SERVICE_URL: process.env.USER_SERVICE_URL || "http://localhost:3001",
  SEARCH_SERVICE_URL: process.env.SEARCH_SERVICE_URL || "http://localhost:3002",
  BOOKING_SERVICE_URL:
    process.env.BOOKING_SERVICE_URL || "http://localhost:3003",
  PAYMENT_SERVICE_URL:
    process.env.PAYMENT_SERVICE_URL || "http://localhost:3004",
  // Requests allowed per minute.
  AUTH_RATE_LIMIT: Number(process.env.AUTH_RATE_LIMIT || 20),
  SEARCH_RATE_LIMIT: Number(process.env.SEARCH_RATE_LIMIT || 300),
  USER_RATE_LIMIT: Number(process.env.USER_RATE_LIMIT || 120),
};

module.exports = { config };
