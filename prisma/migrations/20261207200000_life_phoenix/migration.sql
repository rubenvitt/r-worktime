-- CreateTable
CREATE TABLE "life_phoenix_weeks" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "week" TEXT NOT NULL,
    "steps" INTEGER NOT NULL,
    "stepsDone" INTEGER NOT NULL,
    "flames" INTEGER NOT NULL,
    "flamesDone" INTEGER NOT NULL,
    "flameMinutes" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "life_phoenix_weeks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "life_phoenix_weeks_userId_week_key" ON "life_phoenix_weeks"("userId", "week");

-- AddForeignKey
ALTER TABLE "life_phoenix_weeks" ADD CONSTRAINT "life_phoenix_weeks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
