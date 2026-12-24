const { timingSafeEqual } = require("crypto");
const { config } = require("../config");
const { ForbiddenError } = require("../utils/error");

// Guards /internal routes, which only other services may call.
const internalOnly = (req, res, next) => {
  const given = Buffer.from(req.headers["x-internal-key"] || "");
  const expected = Buffer.from(config.INTERNAL_API_KEY);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new ForbiddenError("Internal endpoint", "INTERNAL_ONLY");
  }
  next();
};

module.exports = { internalOnly };
