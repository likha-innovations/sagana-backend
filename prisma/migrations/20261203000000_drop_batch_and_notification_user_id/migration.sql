ALTER TABLE "compost_batches" DROP CONSTRAINT IF EXISTS "compost_batches_user_id_fkey";
ALTER TABLE "compost_batches" DROP COLUMN IF EXISTS "user_id";

ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_user_id_fkey";
ALTER TABLE "notifications" DROP COLUMN IF EXISTS "user_id";
