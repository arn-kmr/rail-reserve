require("dotenv").config({ quiet: true });
const { defineConfig } = require("prisma/config");

module.exports = defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "node prisma/seed.js" },
  // Empty during "prisma generate" in the Docker build, where no DB is needed.
  datasource: { url: process.env.DATABASE_URL || "" },
});
