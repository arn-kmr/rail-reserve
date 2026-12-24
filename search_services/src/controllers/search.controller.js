const searchService = require("../services/search.service");

const listStations = async (req, res) => {
  res.json({ success: true, data: await searchService.listStations() });
};

const searchTrains = async (req, res) => {
  res.json({ success: true, data: await searchService.searchTrains(req.valid) });
};

const getTrain = async (req, res) => {
  res.json({
    success: true,
    data: await searchService.getTrain(req.params.trainId),
  });
};

const getSeatMap = async (req, res) => {
  const seatMap = await searchService.getSeatMap(req.params.trainId, req.valid);
  res.json({ success: true, data: seatMap });
};

const getTrip = async (req, res) => {
  const trip = await searchService.getTrip(req.params.trainId, req.valid);
  res.json({ success: true, data: trip });
};

module.exports = { listStations, searchTrains, getTrain, getSeatMap, getTrip };
