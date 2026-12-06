-- Der Timing-Sync liest die Arbeits-Wurzeln jetzt aus user_settings.
-- Wer dort noch den Standard hat, im Timing-Sync aber eigene Wurzeln,
-- behält diese, damit der nächste Sync keine Arbeitszeit umsortiert.
UPDATE "user_settings" us
SET "workProjectRoots" = ti."projectRoots", "updatedAt" = NOW()
FROM "timing_integrations" ti
WHERE ti."userId" = us."userId"
  AND (us."workProjectRoots" IS NULL
    OR cardinality(us."workProjectRoots") = 0
    OR us."workProjectRoots" = ARRAY['Work']::TEXT[])
  AND cardinality(ti."projectRoots") > 0
  AND ti."projectRoots" <> ARRAY['Work']::TEXT[];

INSERT INTO "user_settings" ("id", "userId", "workProjectRoots", "updatedAt")
SELECT gen_random_uuid()::TEXT, ti."userId", ti."projectRoots", NOW()
FROM "timing_integrations" ti
WHERE cardinality(ti."projectRoots") > 0
  AND ti."projectRoots" <> ARRAY['Work']::TEXT[]
  AND NOT EXISTS (
    SELECT 1 FROM "user_settings" us WHERE us."userId" = ti."userId"
  );
