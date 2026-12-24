const { Router } = require("express");
const controller = require("../controllers/booking.controller");
const { authenticate } = require("../middlewares/auth.middleware");
const { internalOnly } = require("../middlewares/internal.middleware");
const { validate } = require("../middlewares/validate.middleware");
const {
  createBookingSchema,
  takenSeatsSchema,
  bookingIdSchema,
} = require("../validators/booking.validator");

const router = Router();
const validId = validate(bookingIdSchema, "params");

router.use("/api/bookings", authenticate);
router.post("/api/bookings", validate(createBookingSchema), controller.create);
router.get("/api/bookings", controller.list);
router.get("/api/bookings/:id", validId, controller.get);
router.post("/api/bookings/:id/cancel", validId, controller.cancel);

router.use("/internal", internalOnly);
router.get(
  "/internal/taken-seats",
  validate(takenSeatsSchema, "query"),
  controller.takenSeats,
);
router.get("/internal/bookings/:id", validId, controller.getInternal);

module.exports = router;
