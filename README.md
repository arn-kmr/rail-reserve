# RailReserve

[![CI/CD](https://github.com/arn-kmr/rail-reserve/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/arn-kmr/rail-reserve/actions/workflows/ci-cd.yml)

A train ticket booking backend: four Express.js microservices behind an API
gateway. Its main job is to never sell the same seat twice, even when hundreds
of people try to book it at the same moment.

**Stack:** Node.js 22, Express 5, PostgreSQL + Prisma, Redis, RabbitMQ, Docker Compose

## Architecture

```mermaid
flowchart LR
    Client --> GW["API Gateway :3000<br/>routing, JWT, rate limits"]
    GW --> US["User service"]
    GW --> SS["Search service"]
    GW --> BS["Booking service"]
    GW --> PS["Payment service"]

    SS -- "taken seats" --> BS
    BS -- "validate and price trip" --> SS
    PS -- "amount due" --> BS

    US --> UDB[(user_db)]
    SS --> SDB[(search_db)]
    BS --> BDB[(booking_db)]
    PS --> PDB[(payment_db)]

    US -- "refresh tokens" --> R[(Redis)]
    SS -- "cache" --> R
    BS -- "seat holds" --> R
    GW -- "rate limit counters" --> R

    PS -- "payment.succeeded / payment.failed" --> MQ{{RabbitMQ}}
    MQ --> BS
    BS -- "booking.rejected / booking.cancelled" --> MQ
    MQ -- "refund" --> PS
```

| Folder             | Responsibility                                                        |
| ------------------ | --------------------------------------------------------------------- |
| `api_gateway`      | The only public entry point: routing, JWT checks, CORS, rate limiting |
| `user_services`    | Register, login, JWT access tokens, rotating refresh tokens           |
| `search_services`  | Stations, trains, fares and seat availability, cached in Redis        |
| `booking_services` | Seat holds, bookings, cancellation, expiry                            |
| `payment_services` | Idempotent mock payments and refunds                                  |
| `tests`            | End-to-end tests against the running stack                            |

## Run it

You need Docker, plus Node.js 22.15 or newer for the tests.

```bash
cp .env.example .env        # then set JWT_SECRET and INTERNAL_API_KEY
docker compose up -d --build --wait
```

The API is on http://localhost:3000. Migrations and demo trains are applied on
start. The RabbitMQ dashboard is on http://localhost:15672 (user `admin`).

```bash
cd tests
npm install
npm test
CONCURRENCY=1000 node --test concurrency.test.js   # try more users
```

## How a seat is booked

```mermaid
sequenceDiagram
    actor U as User
    participant B as Booking
    participant R as Redis
    participant P as Payment
    participant Q as RabbitMQ

    U->>B: POST /api/bookings
    B->>R: hold seats (Lua script, 10 min TTL)
    alt seat already held or sold
        B-->>U: 409 SEAT_UNAVAILABLE
    else
        B-->>U: 201 PENDING booking
        U->>P: POST /api/payments (Idempotency-Key)
        P->>Q: payment.succeeded
        Q->>B: payment.succeeded
        B->>B: PostgreSQL transaction: sell seats, CONFIRMED
        B->>R: release hold
    end
```

### Why a seat can't be sold twice

1. **Redis hold (fast).** A Lua script takes all requested seats or none of
   them. Redis runs scripts one at a time, so only one of many simultaneous
   requests can win. The hold expires by itself if the user leaves.
2. **PostgreSQL (final say).** Confirming inserts into `SoldSegment`, whose
   primary key is `(trainId, runDate, seat, segment)`. A second sale of the same
   seat can't be stored. If Redis ever lost its holds, two people might both
   reach payment, but only one would be confirmed and the other refunded. A test
   deletes the holds on purpose to prove this.

Seats are sold per **segment** (the track between two neighbouring stops), so
one seat can be sold from Mumbai to Vadodara and again from Kota to Delhi.

### Payments and events

- **Retries don't charge twice.** `(userId, idempotencyKey)` and `bookingId` are
  unique, and the provider is always called with the same payment id.
- **Events aren't lost.** They are saved in the same transaction as the data
  they describe (transactional outbox) and then sent to RabbitMQ. They can arrive
  twice, so handlers are safe to repeat.
- **Failed messages** are retried every 5 seconds, up to 20 times, then moved to
  a `.dead` queue.

| What happens                       | Booking                | Seat             | Money            |
| ---------------------------------- | ---------------------- | ---------------- | ---------------- |
| Payment succeeds                   | `CONFIRMED`            | sold             | charged          |
| Payment fails                      | `FAILED`               | released         | not charged      |
| Not paid in 10 minutes             | `EXPIRED`              | released         | not charged      |
| Paid, but too late or already sold | `EXPIRED` / `REJECTED` | not sold to them | refunded         |
| User cancels                       | `CANCELLED`            | released         | refunded if paid |

## API

Protected routes need `Authorization: Bearer <accessToken>`.

| Method | Path                                                   | Auth   |                                              |
| ------ | ------------------------------------------------------ | ------ | -------------------------------------------- |
| POST   | `/api/auth/register`                                   |        | `{ name, email, password }`                  |
| POST   | `/api/auth/login`                                      |        | `{ email, password }`, returns `accessToken` |
| POST   | `/api/auth/refresh`                                    | cookie | New access token                             |
| POST   | `/api/auth/logout`                                     | cookie |                                              |
| GET    | `/api/auth/me`                                         | yes    |                                              |
| GET    | `/api/stations`                                        |        |                                              |
| GET    | `/api/trains/search?from=MMCT&to=NDLS&date=YYYY-MM-DD` |        | Trains with fares and free seats             |
| GET    | `/api/trains/:id`                                      |        | Route and coaches                            |
| GET    | `/api/trains/:id/seats?from=&to=&date=`                |        | Seat map                                     |
| POST   | `/api/bookings`                                        | yes    | Holds seats, see below                       |
| GET    | `/api/bookings`, `/api/bookings/:id`                   | yes    |                                              |
| POST   | `/api/bookings/:id/cancel`                             | yes    |                                              |
| POST   | `/api/payments`                                        | yes    | Needs an `Idempotency-Key` header            |
| GET    | `/api/payments/:id`                                    | yes    |                                              |

```jsonc
// POST /api/bookings
{
  "trainId": "12951", "from": "MMCT", "to": "NDLS", "date": "YYYY-MM-DD",
  "passengers": [{ "name": "Asha Rao", "age": 30, "seat": "B1-12" }]
}

// POST /api/payments  (cardToken: "tok_success" or "tok_fail")
{ "bookingId": "<booking id>", "cardToken": "tok_success" }
```

Amounts are in paise. `date` is the day the passenger boards. The timetable is
demo data, not the official one.

## CI/CD

Every push and pull request runs `.github/workflows/ci-cd.yml`:

1. **Test:** starts all eight containers and runs the end-to-end tests.
2. **Publish:** on `main`, if the tests pass, builds one Docker image per service
   and pushes it to GitHub Container Registry, tagged `latest` and with the
   commit id.

## Known limits

- Payments are simulated; no real provider is connected.
- Search results can be up to 10 seconds old. Booking always checks live state.
- All services share one HS256 secret. With separate teams, RS256 would be
  better: only the user service could then create tokens.

## Future improvements

**Next steps**

- [ ] Deploy to a live server with HTTPS
- [x] Run the tests automatically on every push (GitHub Actions)
- [ ] Deploy automatically after the tests pass
- [ ] Limit unpaid seat holds per user, so nobody can block many seats
- [ ] API documentation with Swagger / OpenAPI
- [ ] Unit tests for fares, run dates and booking rules

**Features**

- [ ] Real payment provider in test mode (Razorpay or Stripe) with webhooks
- [ ] Waiting list and RAC, with automatic upgrade when someone cancels
- [ ] Automatic seat assignment with berth preference
- [ ] Email or SMS with the PNR when a booking is confirmed
- [ ] Email verification, password reset and "log out of all devices"
- [ ] Cancellation charges and partial refunds
- [ ] Journeys with a change of train
- [ ] Admin API to manage trains, routes and fares
- [ ] Web frontend with a seat map

**Reliability and scale**

- [ ] One request id across all services, with central logs, metrics and alerts
- [ ] Alerts and a re-send tool for messages in the `.dead` queues
- [ ] Clean-up job for old outbox events
- [ ] Circuit breakers for calls between services
- [ ] Protection against cache stampedes in search
- [ ] RS256 tokens, so only the user service can create them
- [ ] Load testing with k6 to find the first bottleneck
- [ ] Database backups, and several copies of each service

## Working on one service

Copy its `.env.example` to `.env` (use the same `JWT_SECRET` and
`INTERNAL_API_KEY` everywhere), start the infrastructure with
`docker compose up -d postgres redis rabbitmq`, then in the service folder run
`npm install`, `npm run db:generate`, `npm run db:deploy` and `npm run dev`.
