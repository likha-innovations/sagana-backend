import { Module } from '@nestjs/common';
import { BarangaysService } from './barangays.service';
import { BarangaysController } from './barangays.controller';
import { BarangaysSuperAdminController } from './barangays-superadmin.controller';

@Module({
  providers: [BarangaysService],
  controllers: [BarangaysController, BarangaysSuperAdminController],
})
export class BarangaysModule {}
