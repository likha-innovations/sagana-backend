import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Audit } from '../../core/decorators/audit.decorator';
import { SuperAdminOnly } from '../../core/decorators/superadmin-only.decorator';
import { ApiErrorExample, successExample } from '../../core/swagger/examples';
import { BarangaysService } from './barangays.service';
import { CreateBarangayDto } from './dto/create-barangay.dto';

@ApiTags('Barangays')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@SuperAdminOnly()
@Controller('superadmin/barangays')
export class BarangaysSuperAdminController {
  constructor(private readonly barangaysService: BarangaysService) {}

  @Post()
  @Audit({
    action: 'barangay.create',
    entityType: 'barangay',
    description: 'Created barangay',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Superadmin] Create a barangay',
    description:
      'Creates a new barangay with a B-XXXX ID and auto-generated 6-character registration code.',
  })
  @ApiBody({ type: CreateBarangayDto })
  @ApiResponse({
    status: 201,
    description: 'Barangay created.',
    content: {
      'application/json': {
        example: successExample({
          id: 'B-7K9P',
          name: 'Barangay 181',
          code: 'ABC123',
          status: 'active',
          createdAt: '2026-10-10T00:00:00.000Z',
        }),
      },
    },
  })
  @ApiErrorExample(400, 'Invalid barangay payload.', 'Validation failed')
  @ApiErrorExample(
    401,
    'Authentication required.',
    'Authentication token missing',
  )
  @ApiErrorExample(
    403,
    'Superadmin access required.',
    'Superadmin access required',
  )
  @ApiErrorExample(
    409,
    'Barangay name already exists.',
    'Barangay name already exists',
  )
  create(@Body() body: CreateBarangayDto) {
    return this.barangaysService.create(body);
  }
}
