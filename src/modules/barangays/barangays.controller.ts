import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BarangaysService } from './barangays.service';
import { Public } from '../../core/decorators/public.decorator';
import { AdminOnly } from '../../core/decorators/admin-only.decorator';
import { Audit } from '../../core/decorators/audit.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import type { RequestUser } from '../../core/types/auth.types';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiErrorExample,
  barangayCodeBody,
  barangayExample,
  successExample,
} from '../../core/swagger/examples';

@ApiTags('Barangays')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@Controller('barangays')
export class BarangaysController {
  constructor(private readonly barangaysService: BarangaysService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: '[Public] List barangays',
    description:
      'Public list used for account registration and location selection.',
  })
  @ApiResponse({
    status: 200,
    description: 'Barangay IDs and names, sorted by name.',
    content: {
      'application/json': { example: successExample([barangayExample]) },
    },
  })
  findAll() {
    return this.barangaysService.findAll();
  }

  @Public()
  @Post('validate-code')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({
    summary: '[Public] Validate a barangay code',
    description:
      'Checks an active barangay code. Limited to 10 requests per minute.',
  })
  @ApiBody({ schema: barangayCodeBody })
  @ApiResponse({
    status: 201,
    description: 'Matching barangay.',
    content: {
      'application/json': { example: successExample(barangayExample) },
    },
  })
  @ApiErrorExample(400, 'Invalid or inactive code.', 'Invalid barangay code')
  @ApiErrorExample(
    429,
    'Rate limit exceeded.',
    'ThrottlerException: Too Many Requests',
  )
  validateCode(@Body() body: { code?: unknown }) {
    return this.barangaysService.validateCode(body?.code);
  }

  @AdminOnly()
  @Get('code')
  @ApiBearerAuth()
  @ApiQuery({
    name: 'barangayId',
    required: false,
    description: 'Target barangay ID (required for superadmin)',
  })
  @ApiOperation({
    summary: '[Admin] Get barangay code',
    description:
      'Returns the code for the admin’s assigned barangay; the code can be null.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current barangay code.',
    content: {
      'application/json': { example: successExample({ code: 'ABC123' }) },
    },
  })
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
  getCode(
    @CurrentUser() user: RequestUser,
    @Query('barangayId') barangayId?: string,
  ) {
    return this.barangaysService.getCode(user, barangayId);
  }

  @AdminOnly()
  @Post('code/rotate')
  @Audit({
    action: 'barangay.code_rotate',
    entityType: 'barangay',
    description: 'Rotated barangay registration code',
  })
  @ApiBearerAuth()
  @ApiQuery({
    name: 'barangayId',
    required: false,
    description: 'Target barangay ID (required for superadmin)',
  })
  @ApiOperation({
    summary: '[Admin] Rotate barangay code',
    description: 'Replaces the code for the admin’s assigned barangay.',
  })
  @ApiResponse({
    status: 201,
    description: 'New barangay code.',
    content: {
      'application/json': { example: successExample({ code: 'DEF456' }) },
    },
  })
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
  @ApiErrorExample(404, 'Barangay not found.', 'Barangay not found')
  rotateCode(
    @CurrentUser() user: RequestUser,
    @Query('barangayId') barangayId?: string,
  ) {
    return this.barangaysService.rotateCode(user, barangayId);
  }
}
