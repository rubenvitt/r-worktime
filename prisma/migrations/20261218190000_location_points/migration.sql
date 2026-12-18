-- CreateTable
CREATE TABLE "location_points" (
    "userId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "time" TIMESTAMP(3) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyM" DOUBLE PRECISION,
    "speedMps" DOUBLE PRECISION,
    "courseDeg" DOUBLE PRECISION,
    "altitudeM" DOUBLE PRECISION,
    "kind" TEXT NOT NULL DEFAULT 'location',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_points_pkey" PRIMARY KEY ("userId","device","time","kind")
);

-- CreateTable
CREATE TABLE "motion_activities" (
    "userId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "activity" TEXT NOT NULL,
    "confidence" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motion_activities_pkey" PRIMARY KEY ("userId","device","startTime")
);

-- CreateIndex
CREATE INDEX "location_points_userId_time_idx" ON "location_points"("userId", "time");

-- CreateIndex
CREATE INDEX "motion_activities_userId_startTime_idx" ON "motion_activities"("userId", "startTime");

-- AddForeignKey
ALTER TABLE "location_points" ADD CONSTRAINT "location_points_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "motion_activities" ADD CONSTRAINT "motion_activities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
