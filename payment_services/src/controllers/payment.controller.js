const paymentService = require("../services/payment.service");
const { BadRequestError } = require("../utils/error");

const view = ({ id, bookingId, amountPaise, status, createdAt }) => ({
  id,
  bookingId,
  amountPaise,
  status,
  createdAt,
});

const create = async (req, res) => {
  const key = req.get("Idempotency-Key");
  if (!key || key.length > 100) {
    throw new BadRequestError(
      "An Idempotency-Key header (max 100 characters) is required",
      "IDEMPOTENCY_KEY_REQUIRED",
    );
  }
  const payment = await paymentService.pay(req.user.id, key, req.valid);
  res.json({ success: true, data: view(payment) });
};

const get = async (req, res) => {
  const payment = await paymentService.getPayment(req.user.id, req.valid.id);
  res.json({ success: true, data: view(payment) });
};

module.exports = { create, get };
