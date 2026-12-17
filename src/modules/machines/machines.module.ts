import { Module } from '@nestjs/common';
import { MachinesService } from './machines.service';
import { MachinesController } from './machines.controller';
import { MachinesSuperAdminController } from './machines-superadmin.controller';
import { TelemetryModule } from '../telemetry/telemetry.module';

@Module({
  imports: [TelemetryModule],
  controllers: [MachinesController, MachinesSuperAdminController],
  providers: [MachinesService],
})
export class MachinesModule {}
