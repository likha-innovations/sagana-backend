import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SuperAdminOnly } from '../../core/decorators/superadmin-only.decorator';
import { Audit } from '../../core/decorators/audit.decorator';
import { UsersService } from './users.service';
import { CreateAdminDto } from './dto/create-admin.dto';
import { UpdateAdminDto } from './dto/update-admin.dto';
import { UpdateOperatorStatusDto } from './dto/update-operator-status.dto';
import {
  ApiErrorExample,
  profileExample,
  successExample,
} from '../../core/swagger/examples';

@ApiTags('Users')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@SuperAdminOnly()
@Controller('superadmin/admins')
export class UsersSuperAdminController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @Audit({
    action: 'admin.create',
    entityType: 'user',
    description: 'Created barangay admin',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Superadmin] Create a barangay admin',
    description:
      'Creates a Clerk admin user with status=pending and temporary password, syncs to Postgres, and emails the invite link.',
  })
  @ApiBody({ type: CreateAdminDto })
  @ApiResponse({
    status: 201,
    description: 'Admin created.',
    content: {
      'application/json': {
        example: successExample({
          user: profileExample,
          temporaryPassword: 'TempPass123!',
          emailSent: true,
        }),
      },
    },
  })
  @ApiErrorExample(
    400,
    'Invalid payload or weak password.',
    'Validation failed',
  )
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
  @ApiErrorExample(409, 'Email already exists.', 'Email is already registered')
  createAdmin(@Body() body: CreateAdminDto) {
    return this.usersService.createAdmin(body);
  }

  @Get()
  @ApiOperation({
    summary: '[Superadmin] List all barangay admins',
    description:
      'Returns all admin accounts across all barangays, newest first.',
  })
  @ApiResponse({
    status: 200,
    description: 'Admins retrieved successfully.',
    content: {
      'application/json': { example: successExample([profileExample]) },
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
  listAdmins() {
    return this.usersService.listAdmins();
  }

  @Patch(':id')
  @Audit({
    action: 'admin.update',
    entityType: 'user',
    description: 'Updated barangay admin profile',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Superadmin] Update a barangay admin name',
    description:
      'Updates an admin account firstName and lastName in PostgreSQL and syncs to Clerk.',
  })
  @ApiParam({
    name: 'id',
    description: 'Admin Clerk User ID',
    example: 'user_123',
  })
  @ApiBody({ type: UpdateAdminDto })
  @ApiResponse({
    status: 200,
    description: 'Admin updated.',
    content: {
      'application/json': { example: successExample(profileExample) },
    },
  })
  @ApiErrorExample(400, 'Invalid payload.', 'Validation failed')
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
  @ApiErrorExample(404, 'Admin not found.', 'Admin not found')
  updateAdmin(@Param('id') id: string, @Body() body: UpdateAdminDto) {
    return this.usersService.updateAdmin(id, body);
  }

  @Patch(':id/status')
  @Audit({
    action: 'admin.status_update',
    entityType: 'user',
    description: 'Updated barangay admin status',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Superadmin] Suspend or restore a barangay admin',
    description:
      'Sets admin status to active or suspended, updates archivedAt, syncs Clerk metadata, and revokes active sessions on suspend.',
  })
  @ApiParam({
    name: 'id',
    description: 'Admin Clerk User ID',
    example: 'user_123',
  })
  @ApiBody({ type: UpdateOperatorStatusDto })
  @ApiResponse({
    status: 200,
    description: 'Admin status updated.',
    content: {
      'application/json': { example: successExample(profileExample) },
    },
  })
  @ApiErrorExample(400, 'Invalid status.', 'Validation failed')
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
  @ApiErrorExample(404, 'Admin not found.', 'Admin not found')
  updateAdminStatus(
    @Param('id') id: string,
    @Body() body: UpdateOperatorStatusDto,
  ) {
    return this.usersService.updateAdminStatus(id, body.status);
  }

  @Post(':id/reset-password')
  @Audit({
    action: 'admin.reset_password',
    entityType: 'user',
    description: 'Reset barangay admin password',
  })
  @ApiOperation({
    summary: '[Superadmin] Reset a barangay admin password',
    description:
      'Generates a new temporary password in Clerk, sets status to pending, revokes active sessions, and emails the temporary password via Resend.',
  })
  @ApiParam({
    name: 'id',
    description: 'Admin Clerk User ID',
    example: 'user_123',
  })
  @ApiResponse({
    status: 201,
    description: 'Admin password reset.',
    content: {
      'application/json': {
        example: successExample({
          emailSent: true,
          temporaryPassword: 'TempPass123!',
        }),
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
  @ApiErrorExample(404, 'Admin not found.', 'Admin not found')
  resetAdminPassword(@Param('id') id: string) {
    return this.usersService.resetAdminPassword(id);
  }

  @Delete(':id')
  @Audit({
    action: 'admin.delete',
    entityType: 'user',
    description: 'Deleted barangay admin',
  })
  @ApiOperation({
    summary: '[Superadmin] Delete a barangay admin',
    description:
      'Hard-deletes a barangay admin from Clerk and PostgreSQL. If no other admin remains in the same barangay, cascade-deletes that barangay’s operators from Clerk and PostgreSQL as well.',
  })
  @ApiParam({
    name: 'id',
    description: 'Admin Clerk User ID',
    example: 'user_123',
  })
  @ApiResponse({
    status: 200,
    description: 'Admin deleted.',
    content: {
      'application/json': {
        example: successExample({
          id: 'user_123',
          deleted: true,
          deletedOperatorIds: [],
        }),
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
  @ApiErrorExample(404, 'Admin not found.', 'Admin not found')
  deleteAdmin(@Param('id') id: string) {
    return this.usersService.deleteAdmin(id);
  }
}
