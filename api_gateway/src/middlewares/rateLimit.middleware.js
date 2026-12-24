const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const RedisClient = require("../config/redis");

// Counters live in Redis so that several gateway instances share one limit.
const createLimiter = ({ name, limit, byUser = false }) =>
  rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // A Redis outage should not take the whole API down.
    passOnStoreError: true,
    keyGenerator: (req) => (byUser ? req.user.id : ipKeyGenerator(req.ip)),
    store: new RedisStore({
      prefix: `ratelimit:${name}:`,
      sendCommand: (...args) => RedisClient.getInstance().sendCommand(args),
    }),
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: "TOO_MANY_REQUESTS",
        message: "Too many requests, please try again shortly",
      });
    },
  });

module.exports = { createLimiter };
