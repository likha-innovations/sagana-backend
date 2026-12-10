BEGIN;

ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_verification_status_check";
ALTER TABLE "users" DROP COLUMN IF EXISTS "verification_status";

COMMIT;
