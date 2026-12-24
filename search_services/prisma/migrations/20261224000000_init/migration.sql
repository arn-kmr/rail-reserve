-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Station" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,

    CONSTRAINT "Station_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "Train" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "runsOn" INTEGER[],

    CONSTRAINT "Train_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RouteStop" (
    "trainId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "stationCode" TEXT NOT NULL,
    "arrival" TEXT,
    "departure" TEXT,
    "dayOffset" INTEGER NOT NULL,
    "distanceKm" INTEGER NOT NULL,

    CONSTRAINT "RouteStop_pkey" PRIMARY KEY ("trainId","sequence")
);

-- CreateTable
CREATE TABLE "Coach" (
    "trainId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "classType" TEXT NOT NULL,
    "seatCount" INTEGER NOT NULL,
    "farePaisePerKm" INTEGER NOT NULL,

    CONSTRAINT "Coach_pkey" PRIMARY KEY ("trainId","code")
);

-- CreateIndex
CREATE INDEX "RouteStop_stationCode_idx" ON "RouteStop"("stationCode");

-- CreateIndex
CREATE UNIQUE INDEX "RouteStop_trainId_stationCode_key" ON "RouteStop"("trainId", "stationCode");

-- AddForeignKey
ALTER TABLE "RouteStop" ADD CONSTRAINT "RouteStop_trainId_fkey" FOREIGN KEY ("trainId") REFERENCES "Train"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteStop" ADD CONSTRAINT "RouteStop_stationCode_fkey" FOREIGN KEY ("stationCode") REFERENCES "Station"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coach" ADD CONSTRAINT "Coach_trainId_fkey" FOREIGN KEY ("trainId") REFERENCES "Train"("id") ON DELETE CASCADE ON UPDATE CASCADE;
