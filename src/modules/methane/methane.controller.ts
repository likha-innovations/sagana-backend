import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminOnly } from '../../core/decorators/admin-only.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { ApiErrorExample, successExample } from '../../core/swagger/examples';
import type { RequestUser } from '../../core/types/auth.types';
import { MethaneQueryDto } from './dto/methane-query.dto';
import { MethaneService } from './methane.service';

const methaneSummaryExample = {
  barangayId: 'brgy_176',
  baseline: 'managed_landfill',
  methodology: {
    standard: 'IPCC 2006 Volume 5 (Waste) Tier 1 / AR6 GWP100',
    parameters: {
      doc: 0.15,
      docf: 0.5,
      mcf: 1,
      f: 0.5,
      molecularWeightRatio: 1.3333,
      ox: 0.1,
      efLandfill: 0.045,
      efCompost: 0.004,
      netCh4Factor: 0.041,
      gwp100: 27.2,
      netCo2eFactor: 1.1152,
    },
  },
  summary: {
    batchCount: 1,
    totalGreensKg: 50,
    totalFeedstockKg: 75,
    avoidedCh4Kg: 2.05,
    avoidedCo2eKg: 55.76,
  },
  batches: [
    {
      batchId: 'CB2611K9P2M4',
      machineId: 'M7K9P2X',
      machineName: 'Sagana 1',
      barangayId: 'brgy_176',
      status: 'completed',
      startDate: '2026-10-01T00:00:00.000Z',
      completionDate: '2026-10-10T00:00:00.000Z',
      greensWeightKg: 50,
      totalWeightKg: 75,
      avoidedCh4Kg: 2.05,
      avoidedCo2eKg: 55.76,
    },
  ],
};

@ApiTags('Emissions')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@AdminOnly()
@Controller('emissions')
export class MethaneController {
  constructor(private readonly methaneService: MethaneService) {}

  @Get('methane')
  @ApiOperation({
    summary: '[Admin/Superadmin] Get avoided methane emissions',
    description:
      'Calculates estimated avoided CH4 and CO2e emissions using the IPCC Tier 1 mass-balance method from logged green feedstocks, scoped to the admin’s barangay (or optional barangayId for superadmin).',
  })
  @ApiQuery({
    name: 'barangayId',
    required: false,
    description: 'Optional barangay filter (superadmin only)',
  })
  @ApiQuery({
    name: 'machineId',
    required: false,
    description: 'Optional machine ID filter',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['active', 'completed'],
    description: 'Optional batch status filter',
  })
  @ApiQuery({
    name: 'startDate',
    required: false,
    type: String,
    description: 'Inclusive batch startDate lower bound (ISO 8601 UTC)',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: 'Inclusive batch startDate upper bound (ISO 8601 UTC)',
  })
  @ApiQuery({
    name: 'baseline',
    required: false,
    enum: ['managed_landfill', 'unmanaged_dumpsite'],
    description:
      'Counterfactual disposal site baseline (default: managed_landfill)',
  })
  @ApiResponse({
    status: 200,
    description: 'Barangay-scoped avoided methane and CO2e summary.',
    content: {
      'application/json': { example: successExample(methaneSummaryExample) },
    },
  })
  @ApiErrorExample(400, 'Invalid query parameters.', 'Invalid date range')
  @ApiErrorExample(
    401,
    'Authentication required.',
    'Authentication token missing',
  )
  @ApiErrorExample(
    403,
    'Admin access and barangay assignment required.',
    'Admin access required',
  )
  getSummary(
    @CurrentUser() user: RequestUser,
    @Query() query: MethaneQueryDto,
  ) {
    return this.methaneService.getSummary(user, query);
  }
}
