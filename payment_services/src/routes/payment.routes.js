const { Router } = require("express");
const controller = require("../controllers/payment.controller");
const { authenticate } = require("../middlewares/auth.middleware");
const { validate } = require("../middlewares/validate.middleware");
const {
  createPaymentSchema,
  paymentIdSchema,
} = require("../validators/payment.validator");

const router = Router();

router.use(authenticate);
router.post("/", validate(createPaymentSchema), controller.create);
router.get("/:id", validate(paymentIdSchema, "params"), controller.get);

module.exports = router;
