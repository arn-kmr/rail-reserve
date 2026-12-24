const RedisClient = require("../config/redis");
const logger = require("../config/logger");

// Cache-aside. If Redis is down the caller still gets data, only slower.
const cached = async (key, ttlSeconds, load) => {
  const redis = RedisClient.getInstance();
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit);
  } catch (error) {
    logger.warn(`Cache read failed for ${key}: ${error.message}`);
  }

  const value = await load();
  if (value !== null) {
    redis
      .set(key, JSON.stringify(value), { EX: ttlSeconds })
      .catch((error) => logger.warn(`Cache write failed: ${error.message}`));
  }
  return value;
};

module.exports = { cached };
