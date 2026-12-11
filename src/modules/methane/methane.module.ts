import { Module } from '@nestjs/common';
import { MethaneController } from './methane.controller';
import { MethaneService } from './methane.service';

@Module({
  controllers: [MethaneController],
  providers: [MethaneService],
})
export class MethaneModule {}
