-- CreateTable
CREATE TABLE "git_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "repo" TEXT NOT NULL,
    "repoPath" TEXT NOT NULL,
    "remote" TEXT,
    "branch" TEXT,
    "ticket" TEXT,
    "sha" TEXT,
    "subject" TEXT,
    "isMerge" BOOLEAN NOT NULL DEFAULT false,
    "project" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "git_events_pkey" PRIMARY KEY ("userId","id")
);

-- CreateTable
CREATE TABLE "git_collectors" (
    "userId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "git_collectors_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "git_events_userId_occurredAt_idx" ON "git_events"("userId", "occurredAt");

-- AddForeignKey
ALTER TABLE "git_events" ADD CONSTRAINT "git_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "git_collectors" ADD CONSTRAINT "git_collectors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
