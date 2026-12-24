const { Router } = require("express");
const controller = require("../controllers/search.controller");
const { internalOnly } = require("../middlewares/internal.middleware");
const { validate } = require("../middlewares/validate.middleware");
const { journeySchema } = require("../validators/search.validator");

const router = Router();
const validJourney = validate(journeySchema, "query");

router.get("/api/stations", controller.listStations);
router.get("/api/trains/search", validJourney, controller.searchTrains);
router.get("/api/trains/:trainId", controller.getTrain);
router.get("/api/trains/:trainId/seats", validJourney, controller.getSeatMap);

// Used by the booking service to validate a journey and price it.
router.get(
  "/internal/trains/:trainId/trip",
  internalOnly,
  validJourney,
  controller.getTrip,
);

module.exports = router;
