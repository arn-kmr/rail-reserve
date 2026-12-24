const { AppError } = require("../utils/error");
const logger = require("../config/logger");

module.exports = (err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: err.code,
      message: err.message,
    });
  }

  // Errors raised by express.json(), e.g. malformed JSON or an oversized body.
  if (err.expose && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({
      success: false,
      error: "INVALID_REQUEST_BODY",
      message: err.message,
    });
  }

  logger.error(`Unhandled error: ${err.stack || err.message}`);
  return res.status(500).json({
    success: false,
    error: "INTERNAL_SERVER_ERROR",
    message: "Internal Server Error",
  });
};
