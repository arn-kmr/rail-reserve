const { z } = require("zod");

const email = z.string().trim().toLowerCase().pipe(z.email());

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  // bcrypt only uses the first 72 bytes of a password.
  password: z
    .string()
    .min(8)
    .refine((value) => Buffer.byteLength(value) <= 72, "must be at most 72 bytes"),
});

const loginSchema = z.object({ email, password: z.string().min(1) });

module.exports = { registerSchema, loginSchema };
