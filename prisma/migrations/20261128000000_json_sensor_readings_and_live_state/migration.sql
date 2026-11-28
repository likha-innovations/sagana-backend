-- AlterTable: add live_state JSONB column to machines
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "live_state" JSONB;

-- DropTable: remove legacy telemetry_logs table
DROP TABLE IF EXISTS "telemetry_logs";

-- AlterTable: convert sensor_readings from vertical (sensor_id, value) to JSON (payload)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'sensor_readings'
          AND column_name = 'sensor_id'
    ) THEN
        TRUNCATE TABLE "sensor_readings";
        ALTER TABLE "sensor_readings" DROP CONSTRAINT IF EXISTS "sensor_readings_sensor_id_fkey";
        ALTER TABLE "sensor_readings" DROP COLUMN "sensor_id";
    END IF;
END $$;

ALTER TABLE "sensor_readings" DROP COLUMN IF EXISTS "value";
ALTER TABLE "sensor_readings" ADD COLUMN IF NOT EXISTS "payload" JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "sensor_readings" ALTER COLUMN "payload" DROP DEFAULT;

-- CreateIndex: index for batch-scoped JSON sensor_readings queries
CREATE INDEX IF NOT EXISTS "sensor_readings_batch_id_recorded_at_idx" ON "sensor_readings"("batch_id", "recorded_at");
