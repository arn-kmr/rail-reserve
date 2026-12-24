const bookingService = require("../services/booking.service");

const create = async (req, res) => {
  const booking = await bookingService.createBooking(req.user.id, req.valid);
  res.status(201).json({ success: true, data: booking });
};

const list = async (req, res) => {
  const bookings = await bookingService.listUserBookings(req.user.id);
  res.json({ success: true, data: bookings });
};

const get = async (req, res) => {
  const booking = await bookingService.getUserBooking(
    req.user.id,
    req.valid.id,
  );
  res.json({ success: true, data: booking });
};

const cancel = async (req, res) => {
  const booking = await bookingService.cancelBooking(req.user.id, req.valid.id);
  res.json({ success: true, data: booking });
};

const getInternal = async (req, res) => {
  const booking = await bookingService.getBooking(req.valid.id);
  res.json({ success: true, data: booking });
};

const takenSeats = async (req, res) => {
  const seats = await bookingService.getTakenSeats(req.valid);
  res.json({ success: true, data: seats });
};

module.exports = { create, list, get, cancel, getInternal, takenSeats };
