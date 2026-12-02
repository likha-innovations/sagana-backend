DROP INDEX IF EXISTS "compost_batches_batch_code_key";
ALTER TABLE "compost_batches" DROP COLUMN IF EXISTS "batch_code";
