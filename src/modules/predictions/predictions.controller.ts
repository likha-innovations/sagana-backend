import { Controller, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminOnly } from '../../core/decorators/admin-only.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import type { RequestUser } from '../../core/types/auth.types';
import { BatchesService } from '../batches/batches.service';
import { PredictionsService } from './predictions.service';

@ApiTags('Predictions')
@ApiBearerAuth('JWT-auth')
@Controller('batches')
export class PredictionsController {
  constructor(
    private readonly batchesService: BatchesService,
    private readonly predictionsService: PredictionsService,
  ) {}

  @Post(':id/predict')
  @AdminOnly()
  @ApiOperation({ summary: 'Trigger a prediction run for a batch' })
  async trigger(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    await this.batchesService.get(user, id);
    return this.predictionsService.runForBatch(id);
  }
}
