import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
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
