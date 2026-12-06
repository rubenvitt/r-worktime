-- Lebensbereiche; Projekte verweisen an der Wurzel darauf
CREATE TABLE "life_areas" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "zunderAreaId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "life_areas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "life_areas_userId_zunderAreaId_key" ON "life_areas"("userId", "zunderAreaId");

ALTER TABLE "life_areas" ADD CONSTRAINT "life_areas_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "projects" ADD COLUMN "areaId" TEXT;

ALTER TABLE "projects" ADD CONSTRAINT "projects_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "life_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
