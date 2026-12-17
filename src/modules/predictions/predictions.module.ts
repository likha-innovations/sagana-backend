import { Module } from '@nestjs/common';
import { BatchesModule } from '../batches/batches.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PredictionSchedulerService } from './prediction-scheduler.service';
import { PredictionsClientService } from './predictions-client.service';
import { PredictionsController } from './predictions.controller';
import { PredictionsService } from './predictions.service';

@Module({
  imports: [BatchesModule, NotificationsModule],
  controllers: [PredictionsController],
  providers: [
    PredictionsClientService,
    PredictionsService,
    PredictionSchedulerService,
  ],
  exports: [PredictionsService],
})
export class PredictionsModule {}
