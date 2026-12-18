-- AlterEnum
ALTER TYPE "EntrySource" ADD VALUE 'TRAVEL';

-- AlterTable
ALTER TABLE "user_settings" ADD COLUMN "travelWorkProjectPath" TEXT NOT NULL DEFAULT 'Work ▸ INNOQ ▸ 🚂 Reisezeit',
ADD COLUMN "travelPersonalProjectPath" TEXT NOT NULL DEFAULT 'Personal';

-- CreateTable
CREATE TABLE "trips" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "vehicle" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'car',
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "distanceKm" DECIMAL(8,1),
    "startName" TEXT,
    "endName" TEXT,
    "startLat" DOUBLE PRECISION,
    "startLon" DOUBLE PRECISION,
    "endLat" DOUBLE PRECISION,
    "endLon" DOUBLE PRECISION,
    "purpose" TEXT NOT NULL,
    "purposeBy" TEXT NOT NULL DEFAULT 'auto',
    "status" TEXT NOT NULL,
    "entryId" TEXT,
    "entryKind" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "travel_places" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusM" INTEGER NOT NULL DEFAULT 500,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "travel_places_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trips_userId_startTime_idx" ON "trips"("userId", "startTime");

-- CreateIndex
CREATE UNIQUE INDEX "trips_userId_source_externalId_key" ON "trips"("userId", "source", "externalId");

-- CreateIndex
CREATE INDEX "travel_places_userId_idx" ON "travel_places"("userId");

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "travel_places" ADD CONSTRAINT "travel_places_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
