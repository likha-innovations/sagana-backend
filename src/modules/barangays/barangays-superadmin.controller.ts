import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Audit } from '../../core/decorators/audit.decorator';
import { SuperAdminOnly } from '../../core/decorators/superadmin-only.decorator';
import { ApiErrorExample, successExample } from '../../core/swagger/examples';
import { BarangaysService } from './barangays.service';
import { CreateBarangayDto } from './dto/create-barangay.dto';
import { ListBarangaysQueryDto } from './dto/list-barangays-query.dto';
import { UpdateBarangayDto } from './dto/update-barangay.dto';

const barangayDetailExample = {
  id: 'B-7K9P',
  name: 'Barangay 181',
  code: 'ABC123',
  status: 'active',
  createdAt: '2026-10-10T00:00:00.000Z',
  userCount: 2,
  machineCount: 1,
};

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

  @Get()
  @ApiOperation({
    summary: '[Superadmin] List all barangays',
    description:
      'Returns all barangays with registration codes, status, and user/machine counts.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['active', 'inactive'],
    description: 'Optional status filter',
  })
  @ApiResponse({
    status: 200,
    description: 'Barangays retrieved successfully.',
    content: {
      'application/json': { example: successExample([barangayDetailExample]) },
    },
  })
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
  list(@Query() query: ListBarangaysQueryDto) {
    return this.barangaysService.listForSuperAdmin(query.status);
  }

  @Get(':id')
  @ApiOperation({
    summary: '[Superadmin] Get a barangay',
    description:
      'Returns a single barangay with its registration code, status, and user/machine counts.',
  })
  @ApiParam({ name: 'id', description: 'Barangay ID', example: 'B-7K9P' })
  @ApiResponse({
    status: 200,
    description: 'Barangay retrieved successfully.',
    content: {
      'application/json': { example: successExample(barangayDetailExample) },
    },
  })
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
  @ApiErrorExample(404, 'Barangay not found.', 'Barangay not found')
  findOne(@Param('id') id: string) {
    return this.barangaysService.findOneForSuperAdmin(id);
  }

  @Patch(':id')
  @Audit({
    action: 'barangay.update',
    entityType: 'barangay',
    description: 'Updated barangay',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Superadmin] Update a barangay',
    description: 'Updates a barangay name and/or active status.',
  })
  @ApiParam({ name: 'id', description: 'Barangay ID', example: 'B-7K9P' })
  @ApiBody({ type: UpdateBarangayDto })
  @ApiResponse({
    status: 200,
    description: 'Barangay updated.',
    content: {
      'application/json': { example: successExample(barangayDetailExample) },
    },
  })
  @ApiErrorExample(400, 'Invalid update payload.', 'Validation failed')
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
  @ApiErrorExample(404, 'Barangay not found.', 'Barangay not found')
  @ApiErrorExample(
    409,
    'Barangay name already exists.',
    'Barangay name already exists',
  )
  update(@Param('id') id: string, @Body() body: UpdateBarangayDto) {
    return this.barangaysService.update(id, body);
  }

  @Delete(':id')
  @Audit({
    action: 'barangay.delete',
    entityType: 'barangay',
    description: 'Deleted barangay',
  })
  @ApiOperation({
    summary: '[Superadmin] Delete a barangay',
    description:
      'Hard-deletes a barangay if no users or machines are assigned; returns 409 Conflict otherwise.',
  })
  @ApiParam({ name: 'id', description: 'Barangay ID', example: 'B-7K9P' })
  @ApiResponse({
    status: 200,
    description: 'Barangay deleted.',
    content: {
      'application/json': {
        example: successExample({ id: 'B-7K9P', deleted: true }),
      },
    },
  })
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
  @ApiErrorExample(404, 'Barangay not found.', 'Barangay not found')
  @ApiErrorExample(
    409,
    'Barangay has assigned users or machines.',
    'Cannot delete barangay with assigned users or machines',
  )
  remove(@Param('id') id: string) {
    return this.barangaysService.remove(id);
  }
}
