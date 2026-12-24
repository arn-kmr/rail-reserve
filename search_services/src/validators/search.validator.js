const { z } = require("zod");

const stationCode = z.string().trim().toUpperCase().regex(/^[A-Z]{2,5}$/);

const journeySchema = z.object({
  from: stationCode,
  to: stationCode,
  date: z.iso.date(), // boarding date, YYYY-MM-DD (IST)
});

module.exports = { journeySchema };
