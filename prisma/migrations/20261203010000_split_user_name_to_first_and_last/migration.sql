ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "first_name" TEXT,
  ADD COLUMN IF NOT EXISTS "last_name" TEXT;

UPDATE "users"
SET
  "first_name" = CASE
    WHEN "name" IS NULL OR btrim("name") = '' THEN NULL
    ELSE split_part(btrim("name"), ' ', 1)
  END,
  "last_name" = CASE
    WHEN "name" IS NULL OR btrim("name") = '' THEN NULL
    WHEN position(' ' IN btrim("name")) > 0 THEN NULLIF(btrim(substring(btrim("name") FROM position(' ' IN btrim("name")) + 1)), '')
    ELSE NULL
  END
WHERE "name" IS NOT NULL;

ALTER TABLE "users" DROP COLUMN IF EXISTS "name";
