require("dotenv").config({ quiet: true });

const required = (name) => {
  if (!process.env[name]) throw new Error(`Missing env variable ${name}`);
  return process.env[name];
};

const config = {
  SERVICE_NAME: require("../../package.json").name,
  PORT: process.env.PORT || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  REDIS_URL: process.env.REDIS_URL || "redis://localhost:6379",
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET"),
  ACCESS_TOKEN_TTL_SECONDS: Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900),
  REFRESH_TOKEN_TTL_SECONDS: Number(
    process.env.REFRESH_TOKEN_TTL_SECONDS || 7 * 24 * 3600,
  ),
  // Secure cookies need HTTPS, so this stays off for plain http://localhost.
  COOKIE_SECURE: process.env.COOKIE_SECURE === "true",
};

module.exports = { config };
