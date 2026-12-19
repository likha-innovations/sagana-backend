-- CreateTable
CREATE TABLE "batch_predictions" (
    "prediction_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "predicted_phase" TEXT,
    "confidence_score" DOUBLE PRECISION,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "estimated_cooling_days_remaining" DOUBLE PRECISION,
    "is_stabilized" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batch_predictions_pkey" PRIMARY KEY ("prediction_id")
);

-- CreateIndex
CREATE INDEX "batch_predictions_batch_id_created_at_idx" ON "batch_predictions"("batch_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "batch_predictions" ADD CONSTRAINT "batch_predictions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "compost_batches"("batch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
