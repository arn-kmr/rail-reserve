require("dotenv").config({ quiet: true });

const required = (name) => {
  if (!process.env[name]) throw new Error(`Missing env variable ${name}`);
  return process.env[name];
};

const config = {
  SERVICE_NAME: require("../../package.json").name,
  PORT: process.env.PORT || 3003,
  NODE_ENV: process.env.NODE_ENV || "development",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  REDIS_URL: process.env.REDIS_URL || "redis://localhost:6379",
  RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://localhost:5672",
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET"),
  INTERNAL_API_KEY: required("INTERNAL_API_KEY"),
  SEARCH_SERVICE_URL: process.env.SEARCH_SERVICE_URL || "http://localhost:3002",
  // How long the user has to pay.
  HOLD_SECONDS: Number(process.env.HOLD_SECONDS || 600),
  // Extra time the seat stays held, for payments made at the last second.
  HOLD_GRACE_SECONDS: Number(process.env.HOLD_GRACE_SECONDS || 30),
};

module.exports = { config };
