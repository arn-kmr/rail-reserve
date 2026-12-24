const { createClient } = require("redis");
const { config } = require(".");
const logger = require("./logger");

class RedisClient {
  static instance;
  static isConnected = false;

  constructor() {
    // Private constructor to prevent direct instantiation
  }

  static getInstance() {
    if (!RedisClient.instance) {
      RedisClient.instance = createClient({
        url: config.REDIS_URL,
        // Fail fast while disconnected instead of leaving requests hanging.
        disableOfflineQueue: true,
        socket: {
          reconnectStrategy: (retries) => Math.min(retries * 50, 2000),
        },
      });
      RedisClient.setupEventListeners();
    }

    return RedisClient.instance;
  }

  static async connect() {
    const client = RedisClient.getInstance();
    if (!client.isOpen) {
      await client.connect();
    }
    return client;
  }

  static setupEventListeners() {
    RedisClient.instance.on("error", (error) => {
      logger.error(`Redis error: ${error.message}`);
      RedisClient.isConnected = false;
    });

    RedisClient.instance.on("connect", () => {
      logger.info("Connected to Redis");
      RedisClient.isConnected = true;
    });

    RedisClient.instance.on("reconnecting", () => {
      logger.info("Reconnecting to Redis");
      RedisClient.isConnected = false;
    });

    RedisClient.instance.on("end", () => {
      logger.warn("Redis connection ended");
      RedisClient.isConnected = false;
    });

    RedisClient.instance.on("ready", () => {
      logger.info("Redis connection is ready");
      RedisClient.isConnected = true;
    });
  }
}

module.exports = RedisClient;
