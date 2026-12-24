const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { config } = require("../config");
const RedisClient = require("../config/redis");

// Only a hash is stored, so a Redis leak does not expose usable tokens.
const refreshKey = (token) =>
  `refresh:${crypto.createHash("sha256").update(token).digest("hex")}`;

const signAccessToken = (userId) =>
  jwt.sign({}, config.JWT_SECRET, {
    algorithm: "HS256",
    issuer: "irctc",
    subject: userId,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
  });

const issueRefreshToken = async (userId) => {
  const token = crypto.randomBytes(48).toString("base64url");
  await RedisClient.getInstance().set(refreshKey(token), userId, {
    EX: config.REFRESH_TOKEN_TTL_SECONDS,
  });
  return token;
};

// Atomically reads and deletes the token, so each one works only once.
const consumeRefreshToken = (token) =>
  RedisClient.getInstance().getDel(refreshKey(token));

module.exports = { signAccessToken, issueRefreshToken, consumeRefreshToken };
