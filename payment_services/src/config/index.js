require("dotenv").config({ quiet: true });

const required = (name) => {
  if (!process.env[name]) throw new Error(`Missing env variable ${name}`);
  return process.env[name];
};

const config = {
  SERVICE_NAME: require("../../package.json").name,
  PORT: process.env.PORT || 3004,
  NODE_ENV: process.env.NODE_ENV || "development",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://localhost:5672",
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET"),
  INTERNAL_API_KEY: required("INTERNAL_API_KEY"),
  BOOKING_SERVICE_URL:
    process.env.BOOKING_SERVICE_URL || "http://localhost:3003",
};

module.exports = { config };
