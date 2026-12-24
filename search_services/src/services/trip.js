const DAY_MS = 24 * 3600 * 1000;

const addDays = (isoDate, days) =>
  new Date(Date.parse(isoDate) + days * DAY_MS).toISOString().slice(0, 10);

const istInstant = (isoDate, time) => new Date(`${isoDate}T${time}:00+05:30`);

// Works out one journey on a train, or returns null if the train does not
// serve from -> to on that boarding date.
//
// runDate is the day the train left its ORIGIN. Someone boarding a day later
// is still on the same physical train, so seats are always keyed by runDate.
const buildTrip = (train, from, to, date) => {
  const start = train.stops.find((stop) => stop.stationCode === from);
  const end = train.stops.find((stop) => stop.stationCode === to);
  if (!start || !end || start.sequence >= end.sequence) return null;

  const runDate = addDays(date, -start.dayOffset);
  if (!train.runsOn.includes(new Date(runDate).getUTCDay())) return null;

  const distanceKm = end.distanceKm - start.distanceKm;
  return {
    trainId: train.id,
    trainName: train.name,
    from,
    to,
    runDate,
    fromSeq: start.sequence,
    toSeq: end.sequence,
    distanceKm,
    departureAt: istInstant(date, start.departure).toISOString(),
    arrivalAt: istInstant(
      addDays(runDate, end.dayOffset),
      end.arrival,
    ).toISOString(),
    coaches: train.coaches.map((coach) => ({
      code: coach.code,
      classType: coach.classType,
      seatCount: coach.seatCount,
      farePaise: distanceKm * coach.farePaisePerKm,
    })),
  };
};

module.exports = { buildTrip, addDays };
