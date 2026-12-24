// Demo timetable (illustrative, not official). Safe to run repeatedly.
const prisma = require("../src/config/prisma");

const stations = [
  ["MMCT", "Mumbai Central", "Mumbai"],
  ["BRC", "Vadodara Junction", "Vadodara"],
  ["KOTA", "Kota Junction", "Kota"],
  ["NDLS", "New Delhi", "Delhi"],
  ["HWH", "Howrah Junction", "Kolkata"],
  ["GAYA", "Gaya Junction", "Gaya"],
  ["PRYJ", "Prayagraj Junction", "Prayagraj"],
  ["CNB", "Kanpur Central", "Kanpur"],
  ["AGC", "Agra Cantt", "Agra"],
  ["GWL", "Gwalior Junction", "Gwalior"],
  ["RKMP", "Rani Kamalapati", "Bhopal"],
];

const DAILY = [0, 1, 2, 3, 4, 5, 6];

// Stops: [station, arrival, departure, dayOffset, distanceKm]
// Coaches: [code, class, seats, fare in paise per km]
const trains = [
  {
    id: "12951",
    name: "Mumbai Rajdhani Express",
    runsOn: DAILY,
    stops: [
      ["MMCT", null, "17:00", 0, 0],
      ["BRC", "20:50", "21:00", 0, 392],
      ["KOTA", "03:10", "03:20", 1, 919],
      ["NDLS", "08:30", null, 1, 1384],
    ],
    coaches: [
      ["B1", "3A", 64, 210],
      ["B2", "3A", 64, 210],
      ["A1", "2A", 46, 300],
    ],
  },
  {
    id: "12301",
    name: "Howrah Rajdhani Express",
    runsOn: [1, 2, 3, 4, 5, 6],
    stops: [
      ["HWH", null, "16:50", 0, 0],
      ["GAYA", "22:35", "22:40", 0, 458],
      ["PRYJ", "02:40", "02:45", 1, 816],
      ["CNB", "04:50", "04:55", 1, 1010],
      ["NDLS", "10:05", null, 1, 1450],
    ],
    coaches: [
      ["B1", "3A", 64, 210],
      ["A1", "2A", 46, 300],
    ],
  },
  {
    id: "12002",
    name: "Bhopal Shatabdi Express",
    runsOn: DAILY,
    stops: [
      ["NDLS", null, "06:00", 0, 0],
      ["AGC", "07:50", "07:55", 0, 195],
      ["GWL", "09:23", "09:28", 0, 313],
      ["RKMP", "14:40", null, 0, 708],
    ],
    coaches: [
      ["C1", "CC", 78, 170],
      ["C2", "CC", 78, 170],
    ],
  },
];

const seed = async () => {
  await prisma.station.createMany({
    data: stations.map(([code, name, city]) => ({ code, name, city })),
    skipDuplicates: true,
  });
  for (const train of trains) {
    await prisma.train.createMany({
      data: [{ id: train.id, name: train.name, runsOn: train.runsOn }],
      skipDuplicates: true,
    });
    await prisma.routeStop.createMany({
      data: train.stops.map(
        ([stationCode, arrival, departure, dayOffset, distanceKm], index) => ({
          trainId: train.id,
          sequence: index,
          stationCode,
          arrival,
          departure,
          dayOffset,
          distanceKm,
        }),
      ),
      skipDuplicates: true,
    });
    await prisma.coach.createMany({
      data: train.coaches.map(
        ([code, classType, seatCount, farePaisePerKm]) => ({
          trainId: train.id,
          code,
          classType,
          seatCount,
          farePaisePerKm,
        }),
      ),
      skipDuplicates: true,
    });
  }
  console.log(`Seeded ${stations.length} stations and ${trains.length} trains`);
};

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
