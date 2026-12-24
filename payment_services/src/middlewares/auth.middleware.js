const jwt = require("jsonwebtoken");
const { config } = require("../config");
const { UnauthorizedError } = require("../utils/error");

// Verifies "Authorization: Bearer <access token>" and sets req.user.
const authenticate = (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || "").split(" ");
  if (scheme !== "Bearer" || !token) {
    throw new UnauthorizedError("Missing access token", "TOKEN_MISSING");
  }

  try {
    const payload = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "irctc",
    });
    req.user = { id: payload.sub };
  } catch {
    throw new UnauthorizedError("Invalid or expired token", "TOKEN_INVALID");
  }
  next();
};

module.exports = { authenticate };
