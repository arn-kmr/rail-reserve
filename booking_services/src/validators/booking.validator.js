const { z } = require("zod");

const stationCode = z.string().trim().toUpperCase().regex(/^[A-Z]{2,5}$/);

const createBookingSchema = z.object({
  trainId: z.string().regex(/^\d{5}$/),
  from: stationCode,
  to: stationCode,
  date: z.iso.date(),
  passengers: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(80),
        age: z.int().min(1).max(120),
        seat: z.string().regex(/^[A-Z]{1,2}\d{1,2}-[1-9]\d{0,2}$/),
      }),
    )
    .min(1)
    .max(6)
    .refine(
      (list) => new Set(list.map((p) => p.seat)).size === list.length,
      "each passenger needs a different seat",
    ),
});

const takenSeatsSchema = z.object({
  trainId: z.string(),
  runDate: z.iso.date(),
  fromSeq: z.coerce.number().int(),
  toSeq: z.coerce.number().int(),
});

const bookingIdSchema = z.object({ id: z.uuid() });

module.exports = { createBookingSchema, takenSeatsSchema, bookingIdSchema };
