const { BadRequestError } = require("../utils/error");

// Validates req[source] against a zod schema; the parsed value goes to req.valid.
const validate = (schema, source = "body") => (req, res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const message = result.error.issues
      .map((issue) => `${issue.path.join(".") || source}: ${issue.message}`)
      .join("; ");
    throw new BadRequestError(message, "VALIDATION_ERROR");
  }
  req.valid = result.data;
  next();
};

module.exports = { validate };
