-- CreateTable
CREATE TABLE "life_goals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "zunderGoalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emoji" TEXT,
    "lead" TEXT,
    "leadPerWeek" INTEGER,
    "state" TEXT NOT NULL,
    "startsOn" TEXT,
    "endsOn" TEXT,
    "rank" TEXT,
    "projects" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "doneByWeek" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "life_goals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "life_goals_userId_zunderGoalId_key" ON "life_goals"("userId", "zunderGoalId");

-- AddForeignKey
ALTER TABLE "life_goals" ADD CONSTRAINT "life_goals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
