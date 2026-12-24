require("dotenv").config({ quiet: true });

const required = (name) => {
  if (!process.env[name]) throw new Error(`Missing env variable ${name}`);
  return process.env[name];
};

const config = {
  SERVICE_NAME: require("../../package.json").name,
  PORT: process.env.PORT || 3002,
  NODE_ENV: process.env.NODE_ENV || "development",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  REDIS_URL: process.env.REDIS_URL || "redis://localhost:6379",
  DATABASE_URL: required("DATABASE_URL"),
  INTERNAL_API_KEY: required("INTERNAL_API_KEY"),
  BOOKING_SERVICE_URL:
    process.env.BOOKING_SERVICE_URL || "http://localhost:3003",
  // Timetables rarely change; seat availability changes constantly.
  ROUTE_CACHE_SECONDS: Number(process.env.ROUTE_CACHE_SECONDS || 3600),
  SEAT_CACHE_SECONDS: Number(process.env.SEAT_CACHE_SECONDS || 10),
  ADVANCE_BOOKING_DAYS: 60,
};

module.exports = { config };
