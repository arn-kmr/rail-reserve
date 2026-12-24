const { config } = require("../config");
const RedisClient = require("../config/redis");

// Lua scripts run atomically in Redis: no other command can slip in between
// the "is it free?" check and the "take it" write.

// Holds every key or none of them.
const HOLD_SCRIPT = `
for _, key in ipairs(KEYS) do
  if redis.call("EXISTS", key) == 1 then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call("SET", key, ARGV[1], "EX", ARGV[2])
end
return 1`;

// Deletes only keys still owned by this booking, never someone else's hold.
const RELEASE_SCRIPT = `
for _, key in ipairs(KEYS) do
  if redis.call("GET", key) == ARGV[1] then redis.call("DEL", key) end
end
return 1`;

// One entry per seat per segment, e.g. stops 1 -> 3 covers segments 1 and 2.
// Sorted, so concurrent transactions lock rows in the same order.
const listSegments = ({ seats, fromSeq, toSeq }) =>
  [...seats].sort().flatMap((seat) =>
    Array.from({ length: toSeq - fromSeq }, (_, index) => ({
      seat,
      segment: fromSeq + index,
    })),
  );

const holdKeys = (trip) =>
  listSegments(trip).map(
    ({ seat, segment }) =>
      `hold:${trip.trainId}:${trip.runDate}:${seat}:${segment}`,
  );

const holdSeats = async (trip, bookingId) => {
  const ttl = config.HOLD_SECONDS + config.HOLD_GRACE_SECONDS;
  const result = await RedisClient.getInstance().eval(HOLD_SCRIPT, {
    keys: holdKeys(trip),
    arguments: [bookingId, String(ttl)],
  });
  return result === 1;
};

const releaseSeats = (trip, bookingId) =>
  RedisClient.getInstance().eval(RELEASE_SCRIPT, {
    keys: holdKeys(trip),
    arguments: [bookingId],
  });

module.exports = { listSegments, holdSeats, releaseSeats };
