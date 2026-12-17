-- AlterTable
ALTER TABLE "users" ADD COLUMN "archived_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "machines" ADD COLUMN "registered_by_id" TEXT,
ADD COLUMN "allocated_by_id" TEXT;

-- AddForeignKey
ALTER TABLE "machines" ADD CONSTRAINT "machines_registered_by_id_fkey" FOREIGN KEY ("registered_by_id") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machines" ADD CONSTRAINT "machines_allocated_by_id_fkey" FOREIGN KEY ("allocated_by_id") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;
