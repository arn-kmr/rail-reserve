# Project Guide

A walkthrough of this backend, one checkpoint at a time. Each section covers
what was built, why, how it works, the core concepts, the trade-offs, and
interview questions. For setup and the API reference, see [README.md](README.md).

## Roadmap

| # | Checkpoint | Main idea | Guide |
| --- | --- | --- | --- |
| 0 | [Foundation](#checkpoint-0-foundation) | Project structure, Docker, one database per service | Written |
| 1 | [User service](#checkpoint-1-user-service) | Password hashing, JWTs, refresh tokens | Written |
| 2 | [Search service](#checkpoint-2-search-service) | Modelling routes, caching in Redis | Written |
| 3 | [Booking service](#checkpoint-3-booking-service) | Seat holds, transactions, no double booking | Written |
| 4 | [Payment service](#checkpoint-4-payment-service) | Idempotency: safe to retry | Written |
| 5 | [RabbitMQ events](#checkpoint-5-rabbitmq-events) | Outbox, retries, refunds | Written |
| 6 | [API Gateway](#checkpoint-6-api-gateway) | Routing, JWT checks, rate limiting | Written |
| 7 | [Proof](#checkpoint-7-proof) | Concurrency tests, real bugs they found, deployment | Written |

All the code is written and tested. The one thing still open is the live
deployment, described in checkpoint 7.

---

## Checkpoint 0: Foundation

### What

The base that every service stands on:

- Five Node.js apps: `api_gateway` and four services (`user_services`,
  `search_services`, `booking_services`, `payment_services`).
- Three pieces of infrastructure: PostgreSQL, Redis and RabbitMQ.
- One `docker-compose.yml` that starts all eight containers in the right order.
- The same folder layout, config, logging and error format in every service.

### Why

Booking, searching and paying have different needs. Search gets the most
traffic and can be slightly out of date. Booking must always be exactly right.
Payment must never charge twice. Separate services let each one be scaled,
changed and fail on its own: if booking goes down, people can still look up trains.

### How

**One request, layer by layer.** Every service has the same layout:

```text
src/index.js        starts the app and connects to Redis / RabbitMQ
src/routes/         URL -> which checks to run -> which controller
src/middlewares/    runs before the controller: auth, validation, logging, errors
src/controllers/    HTTP only: reads the request, sends the response
src/services/       the business rules
src/config/         environment settings, logger, Prisma and Redis clients
src/utils/          small helpers and error classes
prisma/             database schema and migrations
```

Controllers don't contain business rules, and services know nothing about HTTP
requests. That is why `confirmBooking` can be called by a RabbitMQ message
instead of a web request.

**Errors.** Code throws an error such as `new ConflictError("...",
"SEAT_UNAVAILABLE")`, and `error.middleware.js` turns it into one JSON format:

```json
{ "success": false, "error": "SEAT_UNAVAILABLE", "message": "..." }
```

Unexpected errors are logged in full, but the client only sees "Internal Server
Error", so no internal details leak. Express 5 passes errors from `async`
handlers to this middleware by itself, so no `asyncHandler` wrapper is needed.

**Configuration.** Settings come from environment variables. `config/index.js`
stops the app at startup if a required one is missing, so a mistake shows up
immediately and not during someone's booking.

**Databases.** One PostgreSQL server holds four databases: `user_db`,
`search_db`, `booking_db` and `payment_db`. No service reads another's database;
it asks over HTTP or reacts to an event.

**Startup.** Each container has a health check. Compose starts the services only
when PostgreSQL, Redis and RabbitMQ are healthy, and the gateway only when the
services are. Each service applies its own database migrations before it starts.

**Network.** Only the gateway is meant for clients. The four services publish no
ports, and the infrastructure is reachable only from your own machine
(`127.0.0.1`).

### Core concepts

- **Microservice:** a small app that owns one business area and its data.
- **Database per service:** nobody else can depend on your tables, so you can
  change them freely.
- **Image and container:** an image is the packaged app; a container is a
  running copy of it.
- **Migration:** a versioned SQL file that changes the database structure, so
  every environment ends up with the same tables.
- **Health check:** a small request that asks "are you ready?". A container that
  has started is not always ready to work.
- **Graceful shutdown:** on a stop signal, finish current requests, close
  connections, then exit.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Microservices instead of one app | Independent scaling and failures | More moving parts; no single transaction across services |
| Four databases on one server | Clear ownership, cheap to run | The server is still one shared point of failure |
| Common files copied into each service | Each service builds alone | A fix must be made in every copy; a shared package would solve that |
| Docker Compose | One command starts everything | One machine only; Kubernetes would be needed for many |

### Interview Q&A

**Why microservices? Isn't it too much for this project?**
For a small team, one well-organised app would be simpler, and I would start
there. I chose microservices to learn the hard parts: keeping data consistent
without a shared transaction, handling partial failures, and messaging.

**How do the services talk to each other?**
HTTP when the answer is needed immediately, such as the payment service asking
for the amount due. RabbitMQ when something has happened and others should react,
such as "payment succeeded".

**Why can't the payment service just read the booking table?**
Then any change to that table could break payments, and rules inside the booking
service could be bypassed. Asking the booking service keeps one owner.

**With separate databases, how do you keep data consistent?**
Each service uses a local transaction and publishes an event. If a later step
fails, an opposite action undoes the earlier one, such as a refund. This is the
saga pattern (checkpoint 5).

**What does `depends_on: service_healthy` add over plain `depends_on`?**
Plain `depends_on` waits only for the container to start. PostgreSQL needs a few
more seconds before it accepts connections, so services could crash at startup.

**What happens if Redis goes down?**
I tested it. Search still works by reading from PostgreSQL. Booking answers 503,
because it can't hold seats safely. It recovers when Redis returns.

### Try it yourself

```bash
docker compose ps                       # eight healthy containers
curl http://localhost:3000/health       # {"message":"ok"}
docker compose stop search_services
curl http://localhost:3000/api/stations # 502 BAD_GATEWAY, other routes still work
docker compose start search_services
```

---

## Checkpoint 1: User service

### What

Accounts and sessions. The code is in `user_services`.

| Endpoint | What it does |
| --- | --- |
| `POST /api/auth/register` | Creates an account |
| `POST /api/auth/login` | Checks the password, returns an access token and sets a refresh cookie |
| `POST /api/auth/refresh` | Swaps the refresh cookie for a new pair of tokens |
| `POST /api/auth/logout` | Deletes the refresh token |
| `GET /api/auth/me` | Returns the logged-in user |

### Why

Every booking and payment belongs to someone, so the system must know who is
asking. The booking and payment services should also be able to check that
without calling the user service on every request.

### How

**Register** (`services/auth.service.js`)

1. Zod validates the input. The email is trimmed and lowercased, so
   `Asha@x.com` and `asha@x.com` are the same account.
2. bcrypt hashes the password. Only the hash is stored.
3. The user is inserted. If the email exists, PostgreSQL's unique constraint
   refuses it (Prisma error `P2002`) and the client gets `409 EMAIL_TAKEN`.

There is no "does this email exist?" query first. Two simultaneous requests
could both be told "no" and both insert. The constraint can't be fooled that way.

**Login**

1. Find the user by email and compare the password with the stored hash.
2. If either is wrong, give the same answer: `401 INVALID_CREDENTIALS`.
3. If the email is unknown, still compare against a dummy hash. Otherwise a
   faster reply would reveal that the email isn't registered.
4. Issue two tokens:

| | Access token | Refresh token |
| --- | --- | --- |
| Used for | Every API request | Only getting a new access token |
| Format | Signed JWT | 48 random bytes |
| Lifetime | 15 minutes | 7 days |
| Sent in | `Authorization: Bearer` header | httpOnly cookie |
| Stored on the server | No | Yes, as a SHA-256 hash in Redis |

**Checking a request** (`middlewares/auth.middleware.js`). The JWT holds the
user id (`sub`), the issuer and the expiry time. The middleware verifies the
signature with `JWT_SECRET` and sets `req.user.id`. No database is needed. The
gateway does this check, and the booking and payment services repeat it, so a
request that somehow skips the gateway is still refused.

**Refresh** (`services/token.service.js`). Redis `GETDEL` reads and deletes the
token in one step, then a new pair is issued. Each refresh token works once.

### Core concepts

- **Authentication and authorization:** authentication is "who are you?";
  authorization is "may you do this?", such as seeing only your own bookings.
- **Hashing and encryption:** encryption can be reversed with a key. Hashing is
  one-way, so even we can't read a password.
- **Salt:** random data added to each password before hashing, so two people
  with the same password get different hashes. bcrypt does this itself.
- **Cost factor:** how slow bcrypt is on purpose. Ours is 10 (2^10 rounds):
  hardly noticeable at login, expensive for someone guessing millions.
- **JWT:** `header.payload.signature`. It is signed, not encrypted. Anyone can
  read it, but nobody can change it without breaking the signature.
- **Stateless and stateful:** a JWT is checked without a lookup (stateless). A
  refresh token must exist in Redis (stateful), so it can be revoked.
- **httpOnly cookie:** JavaScript can't read it, so a malicious script on the
  page can't steal it. `SameSite=Strict` stops other sites from triggering it.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| JWT access tokens | No lookup on each request | Can't be cancelled; works until it expires, at most 15 minutes |
| Refresh tokens in Redis | Real logout, automatic expiry | If Redis is down, login and refresh fail |
| Each refresh token works once | A used token is worthless if stolen | Two tabs refreshing together: one must log in again |
| One shared secret (HS256) | Simple | Any service holding it could create tokens; RS256 would fix that |
| `EMAIL_TAKEN` on register | Clear message for users | Reveals that an email is registered |

Not built: email verification, password reset, and "log out of all devices".
For a live HTTPS deployment, set `COOKIE_SECURE=true` on the user service.

### Interview Q&A

**Why bcrypt and not SHA-256 for passwords?**
SHA-256 is fast, which helps an attacker try billions of guesses on a leaked
database. bcrypt is deliberately slow and adds a salt.

**Then why SHA-256 for refresh tokens?**
Slow hashing protects guessable secrets. A refresh token is 48 random bytes, so
guessing is hopeless, and a fast hash is enough to make a leak useless.

**Why two tokens?**
The access token goes out with every request, so it is short-lived in case it
leaks. The refresh token keeps the user logged in, is sent only to `/api/auth`,
and can be revoked.

**What happens to the access token on logout?**
It keeps working until it expires, at most 15 minutes. To end it at once, I
would keep a list of revoked token ids in Redis, at the cost of a lookup on
every request.

**Can a user edit the JWT to become someone else?**
They can edit it, but the signature no longer matches, so they get a 401. The
code also accepts only HS256, which blocks the trick of sending a token with the
algorithm set to `none`. A test covers both a forged and an unsigned token.

**Two people register the same email at the same moment. What happens?**
Both inserts reach PostgreSQL, and the unique constraint accepts one. The other
gets a 409. It's the same idea that prevents double booking in checkpoint 3.

**How do you slow down password guessing?**
The gateway allows 20 auth requests per minute per IP address, and bcrypt makes
each guess slow. An attacker with many IPs would also need a limit per account,
which isn't built.

### Try it yourself

Run these in Git Bash:

```bash
URL=http://localhost:3000/api/auth
JSON="Content-Type: application/json"

curl -s $URL/register -H "$JSON" -d '{"name":"Asha Rao","email":"asha@example.com","password":"train2delhi"}'

# Log in. -c saves the refresh cookie to a file.
curl -s -c cookies.txt $URL/login -H "$JSON" -d '{"email":"asha@example.com","password":"train2delhi"}'

# Paste the accessToken from the reply
curl -s $URL/me -H "Authorization: Bearer <accessToken>"

curl -s -b cookies.txt -X POST $URL/refresh   # works
curl -s -b cookies.txt -X POST $URL/refresh   # 401: the token was already used
rm cookies.txt
```

Paste the access token into https://jwt.io to see that its contents are
readable. Only do this with test tokens.

---

## Checkpoint 2: Search service

### What

Everything a person sees before booking. The code is in `search_services`.

| Endpoint | What it returns |
| --- | --- |
| `GET /api/stations` | All stations |
| `GET /api/trains/search?from=&to=&date=` | Trains for that journey, with fares and free seat counts |
| `GET /api/trains/:id` | One train's route and coaches |
| `GET /api/trains/:id/seats?from=&to=&date=` | Every seat, marked free or taken |
| `GET /internal/trains/:id/trip` | For the booking service only: is this journey valid, and what does it cost? |

### Why

People search many times for each ticket they buy, so this service gets the most
traffic. Most of what it reads hardly changes, which makes it ideal for caching.
Keeping it separate also means heavy searching doesn't slow down booking.

### How

**The data** (`prisma/schema.prisma`)

```text
Station     MMCT, "Mumbai Central"
Train       12951, runs on [0..6] (0 = Sunday)
RouteStop   train 12951, sequence 0, MMCT, departs 17:00, day 0, 0 km
            train 12951, sequence 1, BRC,  departs 21:00, day 0, 392 km
            train 12951, sequence 2, KOTA, departs 03:20, day 1, 919 km
            train 12951, sequence 3, NDLS, arrives 08:30, day 1, 1384 km
Coach       train 12951, B1, 3A, 64 seats, 210 paise per km
```

`RouteStop` links trains and stations and adds the order, time and distance.

**One search, step by step** (`services/search.service.js`)

1. Validate the stations and date. Bookings open 60 days ahead.
2. Find trains that stop at both stations (cached for 1 hour).
3. Keep a train only if `from` comes before `to` on its route, it runs that day,
   and it hasn't left yet.
4. Fare = distance between the stops x the coach's price per km.
5. Ask the booking service which seats are taken (cached for 10 seconds) and
   subtract them from the total.

**Run date and boarding date** (`services/trip.js`). Train 12951 leaves Mumbai
on 13 January and reaches Kota at 03:10 on 14 January. Someone boarding in
Kota on the 14th is on the same physical train as someone who boarded in Mumbai
on the 13th. So seats are always tracked by the **run date**, the day the train
left its first station:

```text
run date = boarding date - the stop's day offset
13 Jan   = 14 Jan        - 1
```

Without this, the same seat could be sold to both people.

**Caching** (`utils/cache.js`). The pattern is cache-aside: look in Redis; if the
value is there, return it; if not, load it, save it with an expiry, return it.

| Data | Kept for | Why |
| --- | --- | --- |
| Stations, routes, trains | 1 hour | Timetables rarely change |
| Taken seats | 10 seconds | Changes constantly, but a slightly old count is acceptable |

On my machine a first search took about 190 ms and repeats 9 to 18 ms. That is
a quick look, not a benchmark.

**When something is down**

- Redis down: data is loaded from the source. Slower, but correct.
- Booking service down: search still lists trains, with `availableSeats: null`
  meaning "unknown". The seat map returns 503, because it is useless without
  seat data.

### Core concepts

- **Cache-aside:** the app manages the cache itself; the cache is only a copy.
- **TTL (time to live):** how long Redis keeps a value before deleting it.
- **Stale data:** a cached copy that no longer matches the original. The
  question is never "can it be stale?" but "for how long, and does it hurt?".
- **Source of truth:** the one place whose answer counts. For seats, that is the
  booking service.
- **Graceful degradation:** when a part fails, offer less instead of nothing.
- **Many-to-many relation:** a train has many stations and a station has many
  trains, so a table in between (`RouteStop`) connects them.
- **Money as whole numbers:** fares are in paise (`290640` = ₹2,906.40), because
  decimals like 0.1 can't be stored exactly in floating point.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Short TTL for seats instead of clearing the cache on each booking | Very simple | Counts can be up to 10 seconds old |
| Asking the booking service for seats | One owner of seat data | One extra call per train when the cache is empty |
| Timetable cached for 1 hour | Few database reads | A timetable fix can take an hour to appear unless the keys are deleted |
| Fare = distance x rate | Easy to follow | Real fares also have quotas, taxes and dynamic pricing |

Not built: trains with a change on the way, waiting lists, and an admin screen
for timetables. The three demo trains come from `prisma/seed.js`.

### Interview Q&A

**A user sees a free seat that was sold five seconds ago. Isn't that a bug?**
No, it's a deliberate choice. Search is a hint. The booking service checks the
live state and answers `409 SEAT_UNAVAILABLE`. Nobody can buy a sold seat.

**Why not cache everything for an hour?**
It depends on how fast the data changes and what a wrong value costs. An
hour-old route is fine. An hour-old seat count would mislead people constantly.

**What if a popular key expires and thousands of requests arrive together?**
They all miss and all load it: a cache stampede. This project doesn't handle it.
I would let one request refresh the value behind a short lock while the others
wait or get the old value, or add random variation to the expiry times.

**Why Redis and not a variable in memory?**
Several copies of the service can share Redis, and it survives a service
restart. In-memory would be faster, but each copy would hold different data.

**How do you stop trains in the wrong direction from appearing?**
Every stop has a sequence number, and `from` must have a lower one than `to`.

**How would you handle many more trains?**
The station lookup already has an index and is cached. Next I would fetch
availability for all matching trains in one call instead of one call each, then
add read replicas of the database.

### Try it yourself

In Git Bash, from the project folder:

```bash
DATE=$(date -d '+20 days' +%F)
SEARCH="http://localhost:3000/api/trains/search?from=MMCT&to=NDLS&date=$DATE"

curl -s "$SEARCH"

# Look at the cache. The first command lists keys, the second shows seconds left.
docker compose exec redis redis-cli --scan --pattern 'search:*'
docker compose exec redis redis-cli TTL search:train:12951

# Trains still appear without the booking service, with availableSeats: null
docker compose stop booking_services
sleep 11                      # let the 10-second seat cache expire
curl -s "$SEARCH"
docker compose start booking_services
```

---

## Checkpoint 3: Booking service

### What

The heart of the project: it holds seats, sells them, and makes sure no seat is
ever sold twice. The code is in `booking_services`.

| Endpoint | What it does |
| --- | --- |
| `POST /api/bookings` | Holds 1 to 6 seats and creates a `PENDING` booking |
| `GET /api/bookings`, `/api/bookings/:id` | The user's own bookings |
| `POST /api/bookings/:id/cancel` | Cancels a pending or confirmed booking |

### Why

The simple approach has a gap in it:

```text
Asha:  is B1-12 free?  yes
Ravi:  is B1-12 free?  yes
Asha:  save booking
Ravi:  save booking        <- the same seat is sold twice
```

This is a **race condition**: the result depends on timing. Checking and then
writing are two steps, and someone else can get in between them. Paying also
takes minutes, so the seat has to be reserved during that time without being
sold yet.

### How

There are two layers. Redis is fast and temporary. PostgreSQL is permanent and
has the final say.

**Step 1: hold the seat** (`createBooking` in `services/booking.service.js`)

1. Ask the search service whether the journey is valid and what it costs. The
   price never comes from the client.
2. Hold the seats in Redis. Each key covers one seat on one stretch of track:

   ```text
   hold:12951:2027-01-13:B1-12:0  ->  <booking id>   expires in 630 seconds
   ```

3. Check PostgreSQL in case the seat was already sold.
4. Save a `PENDING` booking. The user has 10 minutes to pay. The hold lasts 30
   seconds longer, to protect payments made at the last moment.

The hold is a small Lua script (`services/seatHold.service.js`):

```lua
for each key: if it exists, stop and return 0
for each key: set it to this booking id, with an expiry
return 1
```

Redis runs a script from start to finish without letting anything else in, so
the gap between checking and writing is gone. It is also all or nothing: a
family of four gets four seats or none.

**Step 2: sell the seat** (`confirmBooking`), when the payment has succeeded.
Everything here is one PostgreSQL transaction:

1. Lock the booking row with `SELECT ... FOR UPDATE`, so payment, expiry and
   cancellation of the same booking happen one after another.
2. If it's already `CONFIRMED`, do nothing. If it's no longer `PENDING`, ask for
   a refund.
3. Insert one `SoldSegment` row per seat per stretch.
4. If every row went in, mark the booking `CONFIRMED` and create a PNR. If any
   row already existed, mark it `REJECTED` and ask for a refund.

After the transaction is saved, the Redis hold is released.

**The final guard** is one line in `prisma/schema.prisma`:

```prisma
@@id([trainId, runDate, seat, segment])
```

A primary key can't contain duplicates. Whatever goes wrong elsewhere,
PostgreSQL will not store a second sale of the same seat.

**Selling one seat for separate stretches.** A segment is the track between two
neighbouring stops:

```text
MMCT --0-- BRC --1-- KOTA --2-- NDLS

Asha:  MMCT -> BRC   uses segment 0
Ravi:  KOTA -> NDLS  uses segment 2      allowed, no overlap
Meera: BRC  -> NDLS  uses segments 1, 2  refused, Ravi has segment 2
```

**When someone doesn't pay.** The Redis hold disappears by itself. Every 5
seconds a job also marks overdue bookings as `EXPIRED`.

```text
PENDING --> CONFIRMED --> CANCELLED
   |------> FAILED     (payment failed)
   |------> EXPIRED    (not paid in time)
   |------> REJECTED   (paid, but the seat was already sold: refunded)
   '------> CANCELLED  (cancelled before paying)
```

### Core concepts

- **Race condition:** a bug that appears only when things happen at the same time.
- **Atomic:** happens completely or not at all, with nothing in between.
- **Transaction:** a group of database changes that are all saved or all undone.
- **Row lock (`FOR UPDATE`):** other transactions wanting this row must wait.
- **Unique constraint:** a rule the database enforces itself, so no bug in the
  app can break it.
- **Lock with an expiry:** if its owner crashes, the lock ends by itself instead
  of blocking the seat forever.
- **Deadlock:** two transactions each waiting for the other. Seats are always
  inserted in sorted order, so everyone queues in the same direction.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Redis holds plus PostgreSQL | Losers get a quick answer, and correctness doesn't depend on Redis | Two systems to understand and run |
| 10-minute hold | Enough time to pay | An unpaid seat is unavailable for that long |
| If Redis is down, refuse bookings (503) | No risky bookings | No new bookings during the outage |
| Seats sold by segment | One seat can earn several fares | One row per seat per segment |
| User chooses the seat | Simple and predictable | Popular seats cause more refusals than automatic seat assignment |

Not built: waiting lists (RAC/WL), automatic seat assignment, and a limit on
unpaid holds per user. Without that limit, one person could block many seats for
10 minutes at a time.

### Interview Q&A

**How do you prevent double booking?**
In two layers. A Redis Lua script lets only one request hold a seat. When payment
succeeds, a PostgreSQL transaction inserts the sold seat, and a primary key makes
a second sale impossible. I tested it with 500 simultaneous requests for one
seat: one got it and 499 were refused.

**If PostgreSQL guarantees it, why use Redis?**
For the minutes between choosing a seat and paying. Without a hold, many people
could pay for one seat and all but one would need a refund. Redis also answers
the losers quickly and expires holds by itself.

**If Redis holds the seat, why do you need the constraint?**
Redis can lose data in a crash or a failover, and a hold can expire while a
payment is on its way. I tested this by deleting the holds so 20 people could
pay for one seat: PostgreSQL confirmed one, and 19 were refunded.

**Why Lua and not `SET NX`?**
`SET NX` does "set if it doesn't exist" for one key. A booking can cover several
seats and segments, and all of them must be held or none.

**Why does each hold store the booking id?**
So a booking releases only its own hold. Suppose mine expired and you now hold
the seat: my late clean-up must not delete yours.

**Why check PostgreSQL after taking the hold, not before?**
Checked before, the seat could be sold between the check and the hold. A buyer
saves the sale first and releases the hold second. So once I have the hold, any
earlier sale is already visible.

**Two confirmations insert the same seat at the same moment. What happens?**
The insert uses `ON CONFLICT DO NOTHING`. The second waits for the first
transaction to finish. If the first is saved, the second inserts fewer rows than
it expected and is rejected. If the first is undone, the second succeeds.

**Could you do it with PostgreSQL alone?**
Yes: store holds in a table with an expiry time and a unique constraint. That is
a good option at a smaller scale, with one system fewer. Redis adds automatic
expiry and takes the load of refused requests off the database.

### Try it yourself

In Git Bash, from the project folder:

```bash
API=http://localhost:3000/api
JSON="Content-Type: application/json"
DATE=$(date -d '+30 days' +%F)

# Create two users and log in
login() {
  curl -s -o /dev/null $API/auth/register -H "$JSON" -d "{\"name\":\"$1\",\"email\":\"$1@example.com\",\"password\":\"train2delhi\"}"
  curl -s $API/auth/login -H "$JSON" -d "{\"email\":\"$1@example.com\",\"password\":\"train2delhi\"}" | sed -E 's/.*"accessToken":"([^"]+)".*/\1/'
}
ASHA=$(login asha.demo)
RAVI=$(login ravi.demo)

# book <token> <from> <to>
book() {
  curl -s $API/bookings -H "$JSON" -H "Authorization: Bearer $1" \
    -d "{\"trainId\":\"12951\",\"from\":\"$2\",\"to\":\"$3\",\"date\":\"$DATE\",\"passengers\":[{\"name\":\"Demo User\",\"age\":30,\"seat\":\"B2-7\"}]}"
  echo
}

book $ASHA MMCT BRC      # PENDING: Asha holds segment 0
book $RAVI MMCT NDLS     # SEAT_UNAVAILABLE: overlaps segment 0
book $RAVI BRC NDLS      # PENDING: the rest of the route is free

# See the holds: one key per segment
docker compose exec redis redis-cli --scan --pattern "hold:12951:$DATE:B2-7:*"
```

If the first booking is refused, someone already has the seat: wait 11 minutes
or change `B2-7`.

Now try to sell a seat twice directly in the database. PostgreSQL refuses with
`duplicate key value violates unique constraint "SoldSegment_pkey"`, and nothing
is saved:

```bash
docker compose exec postgres psql -U admin -d booking_db -c "
  INSERT INTO \"SoldSegment\" VALUES
    ('99999', '2030-01-01', 'B1-1', 0, 'asha'),
    ('99999', '2030-01-01', 'B1-1', 0, 'ravi');"
```

---

## Checkpoint 4: Payment service

### What

Takes payment for a booking, and never charges twice however often the request
is repeated. The code is in `payment_services`.

| Endpoint | What it does |
| --- | --- |
| `POST /api/payments` | Pays for a booking. Needs an `Idempotency-Key` header |
| `GET /api/payments/:id` | Shows one of the user's own payments |

No real money moves. `services/mockProvider.js` stands in for a provider such as
Razorpay or Stripe: `tok_success` always works and `tok_fail` always fails.

### Why

Imagine paying on a train with a weak signal. The app shows an error. There are
two possibilities, and they look exactly the same from the phone:

```text
1. The request never arrived.        Not charged. Retrying is right.
2. The charge worked, but the reply  Charged. A careless retry
   got lost on the way back.         charges a second time.
```

The client can't tell them apart, so the server has to make retrying safe.

### How

**The idempotency key.** The client creates a random key for each payment and
sends the same key with every retry. The server uses it to recognise "I have
seen this one before".

**One payment, step by step** (`pay` in `services/payment.service.js`)

1. Look for a payment with this user and key. If it exists, skip to step 5.
2. Ask the booking service for the booking. It must belong to this user, be
   `PENDING` and not be overdue. **The amount comes from there**, never from
   the client, who could otherwise pay ₹1.
3. Insert a payment as `PROCESSING`.
4. If many identical requests arrive together, the unique constraint lets one
   insert through. The others read that same row and carry on with it.
5. If the payment is finished, return its result. If it's still `PROCESSING`,
   charge it.

**Charging** (`settle`)

1. Call the provider with **our payment id as the reference**. The provider
   remembers references too, so repeating the call returns the first result.
2. In one transaction, move the payment from `PROCESSING` to `SUCCEEDED` or
   `FAILED`, and save an event for the booking service. Only the request that
   actually changes the row saves the event, so there is exactly one.

**Two unique rules** in `prisma/schema.prisma` do the real work:

```prisma
bookingId String @unique              // one payment per booking, ever
@@unique([userId, idempotencyKey])    // one payment per key
```

The first also covers someone paying from two tabs with two different keys.

| The client sends | The server answers |
| --- | --- |
| Same key, same request | The original result |
| Same key, different booking or card | `422 IDEMPOTENCY_KEY_REUSED` |
| Different key, booking already has a payment | `409` |
| No key | `400 IDEMPOTENCY_KEY_REQUIRED` |

**If the service crashes halfway**, the payment stays `PROCESSING`. Every 15
seconds a job looks for payments stuck for over 30 seconds and runs `settle`
again. That is safe, because the provider recognises the reference.

```text
PROCESSING --> SUCCEEDED --> REFUNDED
     '-------> FAILED
```

### Core concepts

- **Idempotent:** doing it many times has the same effect as doing it once. A
  lift button is idempotent; adding an item to a cart is not.
- **Idempotency key:** the label that tells a retry from a new request.
- **Ambiguous failure:** a timeout doesn't say whether the work was done.
- **State machine:** a payment only moves along allowed steps. The update says
  "set `SUCCEEDED` where the status is `PROCESSING`", so it works only once.
- **Reconciliation:** a background job that finds unfinished work and completes
  it.
- **Never trust the client:** price and ownership are always checked on the
  server.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Mock provider | Free, repeatable tests | No webhooks, 3-D Secure or real errors to deal with |
| One payment per booking | Double charging is ruled out by the database | After a failed card, the user must book again |
| The client waits for the result | Simple to use | A slow provider makes the user wait |
| Stuck payments are always completed | No payment is left unknown | If the booking expired meanwhile, the user is charged and then refunded |

With a real provider, the final result usually arrives by **webhook**: the
provider calls our server. That endpoint would need to verify the provider's
signature and tolerate duplicates. Card numbers should go straight from the
browser to the provider, so that our server never sees them.

### Interview Q&A

**How do you make sure nobody is charged twice?**
Three things. The client sends an idempotency key, and the database allows one
payment per key. It also allows one payment per booking. And the provider gets
the same reference on every attempt. I tested 30 simultaneous retries: all 30 got
the same successful payment, and there was one charge.

**Why not just disable the Pay button after a click?**
It helps, but it doesn't cover a lost reply, a page refresh, a second tab or an
automatic network retry. The server is the only place that sees them all.

**What if the server crashes after charging but before saving the result?**
The payment is still `PROCESSING`. The background job repeats the charge with the
same reference, the provider returns the original result, and we save it.

**Two identical requests arrive at the same moment. What happens?**
Both try to insert, and one succeeds. Both then work on the same payment id, so
the provider charges once. Only one can move the row out of `PROCESSING`, so one
event is sent.

**Why is the key unique per user, not globally?**
Two users could happen to send the same key. They must not block each other or
see each other's payments.

**Why save the payment before charging?**
If we charged first and then crashed, money would be taken with no record of it.
Saving first always leaves a trace that can be picked up again.

**Why is there a transaction around the status and the event?**
Otherwise a crash between them could leave a paid booking that is never
confirmed. This is the outbox pattern, explained in checkpoint 5.

### Try it yourself

In Git Bash, from the project folder:

```bash
API=http://localhost:3000/api
JSON="Content-Type: application/json"
DATE=$(date -d '+31 days' +%F)

curl -s -o /dev/null $API/auth/register -H "$JSON" -d '{"name":"Asha Demo","email":"asha.demo@example.com","password":"train2delhi"}'
TOKEN=$(curl -s $API/auth/login -H "$JSON" -d '{"email":"asha.demo@example.com","password":"train2delhi"}' | sed -E 's/.*"accessToken":"([^"]+)".*/\1/')
AUTH="Authorization: Bearer $TOKEN"

# Book a seat and keep the booking id
BOOKING=$(curl -s $API/bookings -H "$JSON" -H "$AUTH" -d "{\"trainId\":\"12951\",\"from\":\"MMCT\",\"to\":\"NDLS\",\"date\":\"$DATE\",\"passengers\":[{\"name\":\"Asha Demo\",\"age\":30,\"seat\":\"B2-8\"}]}" | sed -E 's/.*"data":\{"id":"([^"]+)".*/\1/')

# pay <key>
pay() {
  curl -s $API/payments -H "$JSON" -H "$AUTH" -H "Idempotency-Key: $1" -d "{\"bookingId\":\"$BOOKING\",\"cardToken\":\"tok_success\"}"
  echo
}

pay $BOOKING-1   # SUCCEEDED
pay $BOOKING-1   # the same payment id again: a retry, not a new charge
pay $BOOKING-2   # refused: this booking already has a payment

# The provider's own books show one charge
docker compose exec postgres psql -U admin -d payment_db -c "
  SELECT p.id, p.status, count(c.reference) AS charges
  FROM \"Payment\" p JOIN \"ProviderCharge\" c ON c.reference = p.id
  WHERE p.\"bookingId\" = '$BOOKING' GROUP BY p.id;"

# The payment event has confirmed the booking and given it a PNR
curl -s $API/bookings/$BOOKING -H "$AUTH"
```

If the booking is refused, change `B2-8` to another seat.

---

## Checkpoint 5: RabbitMQ events

### What

The link between payment and booking. When a payment finishes, the booking
service hears about it and confirms the booking or releases the seat. The code is
in the `src/events` folder of `booking_services` and `payment_services`.

| Event | Sent by | What the receiver does |
| --- | --- | --- |
| `payment.succeeded` | Payment | Booking sells the seat |
| `payment.failed` | Payment | Booking releases the seat |
| `booking.rejected` | Booking | Payment refunds the money |
| `booking.cancelled` | Booking | Payment refunds the money |

### Why

Payment and booking have separate databases, so no single transaction can cover
both. If the payment service simply called the booking service over HTTP, and
that service happened to be restarting, the customer would have paid and got no
ticket. A message queue keeps the message until the receiver is ready.

### How

**The path of one event**

```text
payment_db                    RabbitMQ                          booking service
Payment + OutboxEvent  -->  exchange "irctc.events"  -->  queue "booking.payment-events"
(one transaction)           routes by event name              handler, then "ack"
```

**1. Save the event with the data** (`events/outbox.js`). Saving to PostgreSQL
and sending to RabbitMQ are two steps, and a crash can happen between them:

```text
Save, then send:  crash in between -> paid, but nobody is told
Send, then save:  crash in between -> booking confirmed, but no payment saved
```

So the event is saved **in the same transaction** as the payment, in an
`OutboxEvent` table. Twice a second a job sends unsent events and marks them as
sent. This is the **transactional outbox** pattern.

**2. Send it safely** (`events/rabbit.js`). Queues and messages are stored on
disk. The sender waits for RabbitMQ to confirm it has the message before marking
the event as sent. Both services create all the queues at startup, so an event
isn't dropped because the other service hasn't started yet.

**3. Receive it safely.** The receiver sends an `ack` only after its work is
saved. If it crashes first, RabbitMQ delivers the message again.

**4. Expect duplicates.** If the sender crashes after sending but before marking
the event as sent, it sends it again. So handling a message twice must be
harmless:

- `confirmBooking` does nothing if the booking is already `CONFIRMED`.
- `failBooking` changes only `PENDING` bookings.
- `refundPayment` refunds only `SUCCEEDED` payments.

**5. When handling fails**, the message waits 5 seconds in a `.retry` queue and
comes back. After 20 attempts it moves to a `.dead` queue for a person to look
at, so one bad message can't block the others.

```text
booking.payment-events  --fails-->  booking.payment-events.retry
          ^                                   |
          '------------ after 5 s ------------'
20th failure -->  booking.payment-events.dead
```

**The whole story is a saga:** a chain of local transactions in which a later
failure is repaired by an opposite action.

```text
hold seat --> take payment --> sell seat --> done
                   |               |
                   |               '-- already sold: refund the payment
                   '-- failed: release the seat
```

### Core concepts

- **Message queue:** holds messages until a receiver has handled them.
- **Exchange:** receives messages and routes each one to the right queues.
- **Asynchronous:** the sender doesn't wait for the receiver to finish.
- **Ack (acknowledgement):** "handled, you can delete it".
- **At-least-once delivery:** a message is never lost, but may arrive twice.
- **Idempotent consumer:** a receiver that isn't harmed by duplicates.
- **Dead-letter queue:** where messages go when they keep failing.
- **Eventual consistency:** for a moment the payment says paid and the booking
  says pending. Shortly after, they agree.
- **Compensating action:** undoing a finished step with a new one, like a refund.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Events instead of a direct call | Payment works while booking is down | The booking is confirmed a moment after paying, so the client has to check again |
| Outbox table | Events aren't lost in a crash | One more table and job, up to half a second of delay |
| At-least-once delivery | Simple and safe | Every handler must cope with duplicates |
| 20 retries, then the dead queue | Bad messages don't block good ones | If the booking database is down for longer than about 100 seconds, someone must move the messages back |

Not built: an alert when something lands in a `.dead` queue, a tool to send it
again, and a clean-up of old sent events. A real system needs all three.

### Interview Q&A

**What if RabbitMQ is down when a payment succeeds?**
The event is already saved in PostgreSQL. The job keeps trying until RabbitMQ is
back. I tested it: with RabbitMQ stopped, the payment succeeded and the booking
stayed pending. After a restart it was confirmed without anyone doing anything.

**What if the booking service is down?**
The message waits in its queue, on disk, until the service returns.

**What if a message arrives twice?**
Nothing changes. The handler locks the booking, sees it's already `CONFIRMED`,
and stops. I tested this by sending a real event a second time: same PNR, no
extra sold seats, no refund.

**Can you get exactly-once delivery?**
Not in general across a network, because a lost reply always leaves doubt. The
practical answer is at-least-once delivery with idempotent handlers, which gives
the same end result.

**Why an outbox? Why not send right after saving?**
A crash between the two steps would lose the event: the customer has paid and has
no ticket. The outbox makes saving the data and the event one step.

**Why not a distributed transaction (two-phase commit)?**
It keeps locks open across services while they wait for each other, and RabbitMQ
can't take part in one with PostgreSQL. A saga accepts a short delay instead.

**How does the user learn that the booking is confirmed?**
They ask `GET /api/bookings/:id` until it changes. Next steps would be a live
update through server-sent events, or an email.

**Why RabbitMQ and not Kafka?**
We need work queues: each message handled once, retried and then removed.
RabbitMQ does that directly. Kafka suits very large streams of events that many
consumers read and replay.

### Try it yourself

In Git Bash, from the project folder. Stop RabbitMQ, pay, and watch the system
repair itself:

```bash
API=http://localhost:3000/api
JSON="Content-Type: application/json"
DATE=$(date -d '+32 days' +%F)

curl -s -o /dev/null $API/auth/register -H "$JSON" -d '{"name":"Asha Demo","email":"asha.demo@example.com","password":"train2delhi"}'
TOKEN=$(curl -s $API/auth/login -H "$JSON" -d '{"email":"asha.demo@example.com","password":"train2delhi"}' | sed -E 's/.*"accessToken":"([^"]+)".*/\1/')
AUTH="Authorization: Bearer $TOKEN"
BOOKING=$(curl -s $API/bookings -H "$JSON" -H "$AUTH" -d "{\"trainId\":\"12951\",\"from\":\"MMCT\",\"to\":\"NDLS\",\"date\":\"$DATE\",\"passengers\":[{\"name\":\"Asha Demo\",\"age\":30,\"seat\":\"B2-9\"}]}" | sed -E 's/.*"data":\{"id":"([^"]+)".*/\1/')

status() { curl -s $API/bookings/$BOOKING -H "$AUTH" | grep -o '"status":"[A-Z]*"'; }

docker compose stop rabbitmq
curl -s $API/payments -H "$JSON" -H "$AUTH" -H "Idempotency-Key: $BOOKING" -d "{\"bookingId\":\"$BOOKING\",\"cardToken\":\"tok_success\"}"
status    # PENDING: paid, but the booking service hasn't heard yet

# The event is safe in the outbox: sentAt is empty
docker compose exec postgres psql -U admin -d payment_db -c "
  SELECT type, \"createdAt\", \"sentAt\" FROM \"OutboxEvent\" WHERE payload->>'bookingId' = '$BOOKING';"

docker compose start rabbitmq
sleep 25
status    # CONFIRMED (if not, wait a few seconds and run it again)

docker compose exec rabbitmq rabbitmqctl -q list_queues name messages
```

If the booking is refused, change `B2-9` to another seat. You can also see the
queues at http://localhost:15672 (user `admin`, password from `.env`).

---

## Checkpoint 6: API Gateway

### What

The single front door. Clients talk only to the gateway on port 3000, and it
passes each request to the right service. The code is in `api_gateway`.

| Path | Goes to | Login needed | Limit per minute |
| --- | --- | --- | --- |
| `/api/auth` | User service | No (`/me` checks it itself) | 20 per IP address |
| `/api/stations`, `/api/trains` | Search service | No | 300 per IP address |
| `/api/bookings` | Booking service | Yes | 120 per user, shared |
| `/api/payments` | Payment service | Yes | with bookings |
| Anything else | Nowhere: `404` | | |

### Why

Without a gateway, every client would need to know four addresses, and every
service would have to handle CORS and rate limits for itself. With one, those
rules live in one place, and the services can stay hidden on a private network.

### How

**A request passes through these steps in order** (`src/app.js`)

```text
helmet          adds security headers
CORS            which websites may call this API from a browser
logger          method, path, status, duration
JWT check       bookings and payments only: 401 if missing or invalid
rate limit      429 if there are too many requests
proxy           forwards to the service and streams the reply back
404             nothing matched
```

The order matters. The JWT check comes before the limiter on protected routes,
because the limit is counted per user, so we must know who it is first.

**Routing** (`src/proxy.js`). The path is forwarded unchanged, and the body is
streamed through without being read. If a service doesn't respond, the client
gets a clean `502 BAD_GATEWAY` in our usual JSON format.

**JWT check.** The gateway verifies the signature itself, without calling the
user service. Requests with a bad token never reach the services behind it. The
booking and payment services verify the token again and take the user id from it.
They don't trust a header like `x-user-id`, which anyone on the network could fake.

**Rate limiting** (`src/middlewares/rateLimit.middleware.js`). Redis keeps a
counter for each user or IP address that resets after a minute. Because the
counters are in Redis, several gateways would share them. Replies carry
`RateLimit` headers, so clients can see how much is left.

**Internal routes.** Services call each other on `/internal/...` paths. These are
protected three times: the gateway doesn't forward them, the service ports aren't
published, and each call needs a secret `x-internal-key`.

### Core concepts

- **Reverse proxy:** a server that receives requests on behalf of others.
- **API gateway:** a reverse proxy that also applies shared rules.
- **Rate limiting:** a maximum number of requests in a period of time.
- **CORS:** a browser rule about which websites may read our replies. It doesn't
  stop curl or other servers, so it isn't a replacement for login checks.
- **Defence in depth:** several independent checks, so one mistake isn't enough
  to get in.
- **Fail open or fail closed:** what happens when a check itself breaks. "Open"
  lets requests through; "closed" refuses them.
- **401, 403, 429, 502:** not logged in; not allowed; too many requests; the
  service behind us didn't answer.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| One entry point | Shared rules in one place | If the gateway is down, everything is; production needs several copies |
| Own gateway in Express | Easy to read and change | Nginx, Kong or a cloud gateway offers more and is faster |
| JWT checked twice | A service is safe even if the gateway is bypassed | A little repeated work |
| Rate limits fail open if Redis is down | The API stays available | No limits during that time |
| Fixed one-minute windows | Simple | Up to twice the limit can pass around the moment a window resets |
| Auth limit per IP address | Slows password guessing | People sharing one network share the 20 requests |

Not built: circuit breakers (stop calling a service that keeps failing), and one
request id that follows a request through all services.

### Interview Q&A

**What does the gateway do in your project?**
Routing, JWT checks, rate limiting, CORS and security headers. It has no business
rules; those belong to the services.

**If the gateway checks the JWT, why check again in the services?**
If someone reached a service directly, through a mistake in the network setup or
from another hacked container, it would still refuse them. The check is cheap.

**Why keep the rate limit counters in Redis?**
With counters in memory, three gateways would allow three times the limit, and a
restart would reset them.

**Limit by IP address or by user?**
Both. Before login there is no user, so it has to be the IP address. After login
the user is better, because many people can share one address.

**What happens to rate limiting when Redis is down?**
It lets requests through. A limiter is a protection, not a correctness rule, so I
don't want it to take the whole API down. Seat holds are the opposite: there, no
Redis means no booking, because a mistake would cost someone their seat.

**How would the limiter work behind a load balancer?**
All requests would seem to come from the balancer's address. The real one is in
the `X-Forwarded-For` header, which clients can fake. So `TRUST_PROXY` must be set
to the exact number of proxies in front, and the default is 0: trust nobody.

**Fixed window, sliding window or token bucket?**
A fixed window counts per minute and is the simplest, but allows a burst around
the reset. A sliding window smooths that out. A token bucket allows short bursts
while keeping a steady average. Fixed was enough here.

**Isn't the gateway a single point of failure?**
Yes, with one copy. It stores nothing itself, so I can run several behind a load
balancer.

### Try it yourself

In Git Bash:

```bash
API=http://localhost:3000

curl -s $API/api/bookings; echo           # 401: no token
curl -s $API/internal/taken-seats; echo   # 404: not reachable from outside

# How many requests are left in this minute?
curl -si $API/api/stations | grep -i '^ratelimit'

# Guess a password 25 times: 401s first, then 429s
for i in $(seq 25); do
  curl -s -o /dev/null -w '%{http_code} ' $API/api/auth/login \
    -H "Content-Type: application/json" -d '{"email":"asha.demo@example.com","password":"wrong"}'
done; echo
```

After this you can't log in for up to a minute. That's the limiter working.

---

## Checkpoint 7: Proof

### What

Evidence that the system does what the other checkpoints claim: 17 end-to-end
tests in the `tests` folder, two bugs they and other checks uncovered, and a plan
for putting it online. **The live deployment itself has not been done yet.**

| File | What it proves |
| --- | --- |
| `concurrency.test.js` | One seat is sold once, with and without Redis holds |
| `payment.test.js` | No double charge; failed payments release seats; refunds work |
| `expiry.test.js` | Unpaid bookings expire; late payments are refunded |
| `events.test.js` | Failed messages are retried |
| `gateway.test.js` | Login, tokens, input checks, rate limits, hidden internal routes |

### Why

"It works when I click through it" says nothing about race conditions, because one
person clicking never causes one. The claim "no double booking" is worth something
only if a test tries hard to break it.

### How

The tests send real HTTP requests to the running containers and then look inside
PostgreSQL to check what was really saved.

**The main test** creates 500 users and sends 500 bookings for one seat together.
It expects exactly one `201`, 499 `SEAT_UNAVAILABLE`, and one buyer in the
database. I also ran it with 1,000 users, twice: one winner each time.

**The second layer** is tested by deleting the Redis holds, so that 20 people pay
for the same seat. PostgreSQL confirms one, and 19 are refunded.

**Can these tests fail at all?** I broke the hold script on purpose, so it always
said yes. Then 50 out of 50 users "got" the seat and the test failed, as it
should. The PostgreSQL test still passed, which shows that the second layer
doesn't depend on the first.

**Practical details**

- Tests sign their own JWTs with the secret from `.env`, to act as hundreds of
  users without hitting the login limit.
- Each test uses a random free seat, so files can run at the same time.
- To test expiry, the deadline is moved into the past instead of waiting 10 minutes.

### The bugs this uncovered

**1. The gateway dropped connections under load.** This is a good story to tell:

1. *Symptom:* one test failed. A request hung for 30 seconds and was then cut off.
2. *Clue:* the gateway had logged 137 replies of a kind where the tests had sent
   150. The missing 13 requests had never reached our code.
3. *Idea:* new connections wait in a queue until Node accepts them. Node's
   default queue holds 511, and the tests were opening more than that at once.
4. *Proof:* the Linux counter `ListenOverflows` in the gateway stood at 174.
5. *Fix:* a queue of 4096, in `src/utils/startServer.js`. The counter then stayed
   at 0 and the test passed.

The lesson is to look for the cause and not just run a failing test again. A
second run would probably have passed and hidden the bug.

**2. Messages without headers got stuck.** Found while writing checkpoint 5. The
retry code crashed on messages sent by hand from the RabbitMQ dashboard. Fixed, and
`events.test.js` now covers it.

### Putting it online

Not done yet, because it needs a hosting account. The simplest way is one small
Linux server that runs the same Docker Compose file. All eight containers used
about 0.7 GB of memory on my machine, so 2 GB is a sensible minimum.

1. Get a server with Docker, and point a domain name at it.
2. Open only ports 22, 80 and 443 in the provider's firewall.
3. Copy the project there and create `.env` with **new, long, random** values.
   Choose the passwords before the first start: PostgreSQL and RabbitMQ save them
   when their storage is created.
4. Add these to `.env`:

   ```bash
   COOKIE_SECURE=true                # refresh cookie only over HTTPS
   TRUST_PROXY=1                     # one proxy (Caddy) in front of the gateway
   GATEWAY_PUBLISH=127.0.0.1:3000    # reachable only through Caddy
   ```

5. Run `docker compose up -d --build --wait`.
6. Install Caddy, which gets an HTTPS certificate by itself:
   `caddy reverse-proxy --from api.example.com --to localhost:3000`

For real use it would also need database backups, monitoring and alerts.

### Core concepts

- **End-to-end test:** tests the whole system from outside, like a real client.
- **Flaky test:** passes sometimes and fails sometimes. Often a real timing bug.
- **Mutation testing:** breaking the code on purpose to see if the tests notice.
- **Load test:** measures speed and limits. Our concurrency test checks
  *correctness* under load; it isn't a benchmark.
- **Listen backlog:** the queue of new connections waiting to be accepted.
- **Regression test:** makes sure that a fixed bug doesn't come back.

### Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| End-to-end tests only | They prove what users experience, with real databases | Slower, and a failure doesn't point at the exact line; unit tests would help |
| Tests use the development database | No second environment needed | Test bookings stay in it |
| Client and server on one computer | Easy to run | Speed numbers mean little |
| One server for deployment | Cheap and simple | If it fails, everything is offline |

Not built: unit tests, automatic test runs on GitHub (CI), and a real load test.

### Interview Q&A

**How do you know double booking can't happen?**
Two reasons. The design: a primary key in PostgreSQL makes a second sale
impossible to save. And the tests: 500 simultaneous requests, and also 1,000, gave
exactly one winner. When I broke the hold on purpose, the tests noticed.

**Does a passing test prove there are no race conditions?**
No. Tests can show that a bug exists, not that none do. The guarantee comes from the
database constraint; the tests check that I built it correctly.

**Tell me about a difficult bug.**
Use the dropped connections story: symptom, clue, idea, proof, fix.

**How many requests per second can it handle?**
I haven't measured that properly. My test checks correctness, with the client and
server on one laptop. For a real answer I would use a tool such as k6 from another
machine, raise the load step by step, and watch for the first bottleneck.

**What would you improve first?**
Automatic tests on every push, one request id across all services with central
monitoring, a limit on unpaid holds per user, and a real payment provider in
test mode.

**Did you use AI for this project?**
Answer honestly. Say what you used it for, then show that you understand the
result: explain a design choice, a trade-off and the bug above in your own words.

### Try it yourself

In Git Bash, from the `tests` folder, with the containers running:

```bash
npm install
npm test
CONCURRENCY=1000 node --test concurrency.test.js
```

Then see the tests catch a mistake. In
`booking_services/src/services/seatHold.service.js`, change the first `return 0` in
`HOLD_SCRIPT` to `return 1`, rebuild with
`docker compose up -d --build --wait booking_services`, and run the concurrency
test. It fails. Change it back and rebuild.

### For your resume

Every number here comes from a test you can run in front of someone:

- Built a train booking backend with four Express.js microservices behind an API
  Gateway with JWT authentication and Redis-backed rate limiting.
- Prevented double booking using Redis seat holds and PostgreSQL transactions,
  verified with 1,000 concurrent requests for a single seat.
- Coordinated payment and booking through RabbitMQ with a transactional outbox,
  releasing seats automatically when payment fails and refunding late payments.

Only list what you can explain. If a part feels shaky, reread its checkpoint.
