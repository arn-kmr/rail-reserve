const { z } = require("zod");

const createPaymentSchema = z.object({
  bookingId: z.uuid(),
  // Test tokens only: never send real card details to this service.
  cardToken: z.enum(["tok_success", "tok_fail"]),
});

const paymentIdSchema = z.object({ id: z.uuid() });

module.exports = { createPaymentSchema, paymentIdSchema };
