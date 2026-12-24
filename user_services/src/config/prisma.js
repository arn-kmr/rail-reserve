const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { config } = require(".");

const globalForPrisma = global;
const connectionString = config.DATABASE_URL;

if (!globalForPrisma.prisma) {
  const adapter = new PrismaPg({ connectionString });
  globalForPrisma.prisma = new PrismaClient({
    adapter,
    log: ["warn", "error"],
  });
}

const prisma = globalForPrisma.prisma;

module.exports = prisma;
