const cors = require("cors");
const { config } = require("../config");

const corsMiddleware = cors({
  origin: config.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()),
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Accept",
    "Origin",
    "X-Requested-With",
    "Idempotency-Key",
  ],
});

module.exports = { corsMiddleware };
