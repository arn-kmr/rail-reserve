const path = require("path");
require("dotenv").config({
  path: path.join(__dirname, "../../.env"),
  quiet: true,
});
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const { createClient } = require("redis");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const { JWT_SECRET, POSTGRES_PASSWORD, REDIS_PASSWORD } = process.env;

const api = async (method, url, { token, body, headers } = {}) => {
  const response = await fetch(BASE_URL + url, {
    method,
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  const json = await response.json();
  return { status: response.status, headers: response.headers, ...json };
};

// Signs a token directly, so tests can act as hundreds of different users
// without hitting the login rate limit.
const newUser = () =>
  jwt.sign({}, JWT_SECRET, {
    issuer: "irctc",
    subject: crypto.randomUUID(),
    expiresIn: "10m",
  });

const pool = (database) =>
  new Pool({
    connectionString: `postgresql://admin:${POSTGRES_PASSWORD}@127.0.0.1:5432/${database}`,
    max: 2,
  });
const bookingDb = pool("booking_db");
const paymentDb = pool("payment_db");
const redis = createClient({
  url: `redis://:${REDIS_PASSWORD}@127.0.0.1:6379`,
});

const connect = () => redis.connect();
const disconnect = () =>
  Promise.all([bookingDb.end(), paymentDb.end(), redis.close()]);

const dateIn = (days) =>
  new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10);

// A random free seat on the daily train 12951, so runs do not affect each other.
const freeSeat = async ({ from = "MMCT", to = "NDLS" } = {}) => {
  const date = dateIn(crypto.randomInt(3, 55));
  const { data } = await api(
    "GET",
    `/api/trains/12951/seats?from=MMCT&to=NDLS&date=${date}`,
  );
  const free = data.coaches.flatMap((c) => c.seats).filter((s) => s.available);
  const { seat } = free[crypto.randomInt(free.length)];
  return { trainId: "12951", from, to, date, seat };
};

const book = (token, { seat, ...journey }) =>
  api("POST", "/api/bookings", {
    token,
    body: { ...journey, passengers: [{ name: "Test User", age: 30, seat }] },
  });

const pay = (token, bookingId, options = {}) =>
  api("POST", "/api/payments", {
    token,
    body: { bookingId, cardToken: options.cardToken || "tok_success" },
    headers: { "Idempotency-Key": options.key || crypto.randomUUID() },
  });

const waitFor = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(`Timed out waiting for ${what}`);
};

const bookingStatus = async (id) => {
  const { rows } = await bookingDb.query(
    'SELECT status FROM "Booking" WHERE id = $1',
    [id],
  );
  return rows[0].status;
};

const waitForStatus = (id, status) =>
  waitFor(async () => (await bookingStatus(id)) === status, `${id} ${status}`);

const paymentStatus = async (bookingId) => {
  const { rows } = await paymentDb.query(
    'SELECT status FROM "Payment" WHERE "bookingId" = $1',
    [bookingId],
  );
  return rows[0].status;
};

module.exports = {
  api,
  newUser,
  bookingDb,
  paymentDb,
  redis,
  connect,
  disconnect,
  freeSeat,
  book,
  pay,
  waitFor,
  waitForStatus,
  bookingStatus,
  paymentStatus,
};
