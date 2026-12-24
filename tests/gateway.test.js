const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const h = require("./helpers");

before(async () => {
  await h.connect();
  // Start each run with a fresh login allowance.
  const keys = await h.redis.keys("ratelimit:auth:*");
  if (keys.length) await h.redis.del(keys);
});
after(h.disconnect);

const cookieOf = (response) =>
  response.headers.get("set-cookie").split(";")[0];

test("register, login, refresh and logout", async () => {
  const user = {
    name: "Asha Rao",
    email: `Asha.${crypto.randomUUID()}@Example.com`,
    password: "correct horse",
  };
  const post = (path, body, headers) =>
    h.api("POST", `/api/auth/${path}`, { body, headers });

  const registered = await post("register", user);
  assert.equal(registered.status, 201);
  assert.equal(registered.data.user.passwordHash, undefined);
  assert.equal((await post("register", user)).error, "EMAIL_TAKEN");
  assert.equal(
    (await post("register", { ...user, password: "short" })).error,
    "VALIDATION_ERROR",
  );
  assert.equal(
    (await post("login", { ...user, password: "wrong" })).error,
    "INVALID_CREDENTIALS",
  );

  const login = await post("login", user);
  assert.equal(login.status, 200);
  assert.match(login.headers.get("set-cookie"), /HttpOnly/);
  const me = await h.api("GET", "/api/auth/me", {
    token: login.data.accessToken,
  });
  assert.equal(me.data.email, user.email.toLowerCase());

  // Each refresh token works once.
  const cookie = cookieOf(login);
  const refreshed = await post("refresh", undefined, { cookie });
  assert.equal(refreshed.status, 200);
  assert.equal((await post("refresh", undefined, { cookie })).status, 401);

  const latest = { cookie: cookieOf(refreshed) };
  assert.equal((await post("logout", undefined, latest)).status, 200);
  assert.equal((await post("refresh", undefined, latest)).status, 401);
});

test("protected routes reject missing and forged tokens", async () => {
  const forged = jwt.sign({}, "wrong-secret", { issuer: "irctc", subject: "x" });
  const unsigned = jwt.sign({}, "", {
    algorithm: "none",
    issuer: "irctc",
    subject: "x",
  });
  assert.equal((await h.api("GET", "/api/bookings")).status, 401);
  for (const token of [forged, unsigned]) {
    assert.equal((await h.api("GET", "/api/bookings", { token })).status, 401);
  }
});

test("internal routes are not reachable from outside", async () => {
  assert.equal((await h.api("GET", "/internal/taken-seats")).status, 404);
});

test("search finds trains and validates input", async () => {
  const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const search = (query) => h.api("GET", `/api/trains/search?${query}`);

  const found = await search(`from=mmct&to=NDLS&date=${date}`);
  const train = found.data.find((item) => item.trainId === "12951");
  assert.equal(train.classes.find((c) => c.classType === "3A").totalSeats, 128);
  assert.ok(train.classes.every((c) => Number.isInteger(c.availableSeats)));

  assert.deepEqual((await search(`from=NDLS&to=MMCT&date=${date}`)).data, []);
  assert.equal(
    (await search("from=MMCT&to=NDLS&date=2020-01-01")).error,
    "INVALID_DATE",
  );
  assert.equal((await search("from=MMCT")).error, "VALIDATION_ERROR");
});

test("a user sending too many requests is rate limited", async () => {
  const token = h.newUser();
  const results = await Promise.all(
    Array.from({ length: 150 }, () => h.api("GET", "/api/bookings", { token })),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 120);
  assert.equal(results.filter((r) => r.status === 429).length, 30);
  assert.equal(
    (await h.api("GET", "/api/bookings", { token: h.newUser() })).status,
    200,
  );
});
