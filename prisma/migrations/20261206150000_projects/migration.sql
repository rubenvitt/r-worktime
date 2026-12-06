-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "color" TEXT,
    "work" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "timingPaths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_userId_parentId_idx" ON "projects"("userId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "projects_userId_path_key" ON "projects"("userId", "path");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: ein Projekt für jeden bekannten Pfad samt aller Zwischenstufen.
-- Quellen: Einträge beider Arten, laufende Timer und die Arbeits-Wurzeln
-- (ohne eigene Wurzeln gilt "Work", wie bisher).
CREATE TEMP TABLE "_project_paths" AS
WITH raw AS (
  SELECT "userId", "projectPath" AS path FROM "time_entries" WHERE "projectPath" IS NOT NULL
  UNION SELECT "userId", "projectPath" FROM "personal_entries" WHERE "projectPath" IS NOT NULL
  UNION SELECT "userId", "projectPath" FROM "running_timers" WHERE "projectPath" IS NOT NULL
  UNION SELECT u."id", unnest(COALESCE(NULLIF(us."workProjectRoots", '{}'), ARRAY['Work']))
    FROM "users" u LEFT JOIN "user_settings" us ON us."userId" = u."id"
),
segments AS (
  SELECT "userId", array_remove(regexp_split_to_array(btrim(path), '\s*▸\s*'), '') AS s
  FROM raw
)
SELECT DISTINCT "userId",
  array_to_string(s[1:n], ' ▸ ') AS path,
  s[n] AS name,
  CASE WHEN n > 1 THEN array_to_string(s[1:n - 1], ' ▸ ') END AS parent_path
FROM segments, generate_series(1, cardinality(s)) AS n
WHERE cardinality(s) > 0;

INSERT INTO "projects" ("id", "userId", "name", "path", "updatedAt")
SELECT gen_random_uuid()::TEXT, "userId", name, path, NOW() FROM "_project_paths";

UPDATE "projects" c SET "parentId" = p."id"
FROM "_project_paths" pp, "projects" p
WHERE pp."userId" = c."userId" AND pp.path = c.path
  AND p."userId" = c."userId" AND p.path = pp.parent_path;

UPDATE "projects" p SET "work" = true
FROM "users" u LEFT JOIN "user_settings" us ON us."userId" = u."id"
WHERE p."userId" = u."id"
  AND p.path = ANY (COALESCE(NULLIF(us."workProjectRoots", '{}'), ARRAY['Work']));

-- Einträge auf die normalisierte Schreibweise ihres Projekts bringen
UPDATE "time_entries" SET "projectPath" = array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ')
WHERE "projectPath" IS NOT NULL AND "projectPath" <> array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ');
UPDATE "personal_entries" SET "projectPath" = array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ')
WHERE "projectPath" IS NOT NULL AND "projectPath" <> array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ');
UPDATE "running_timers" SET "projectPath" = array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ')
WHERE "projectPath" IS NOT NULL AND "projectPath" <> array_to_string(array_remove(regexp_split_to_array(btrim("projectPath"), '\s*▸\s*'), ''), ' ▸ ');
DROP TABLE "_project_paths";
