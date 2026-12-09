import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminOnly } from '../../core/decorators/admin-only.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { ApiErrorExample } from '../../core/swagger/examples';
import type { RequestUser } from '../../core/types/auth.types';
import { AuditLogsService } from './audit-logs.service';
import { AuditLogQueryDto } from './dto/audit-log-query.dto';

@ApiTags('Audit Logs')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@AdminOnly()
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @ApiOperation({
    summary: '[Admin/Superadmin] List audit logs',
    description:
      'Returns paginated critical-action audit logs. Barangay admins see operator and admin actions within their own barangay only; superadmins see all barangays and roles.',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated audit logs',
  })
  findAll(@CurrentUser() user: RequestUser, @Query() query: AuditLogQueryDto) {
    return this.auditLogsService.findAll(user, query);
  }
}
