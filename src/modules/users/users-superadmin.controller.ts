import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SuperAdminOnly } from '../../core/decorators/superadmin-only.decorator';
import { UsersService } from './users.service';
import { CreateAdminDto } from './dto/create-admin.dto';
import {
  ApiErrorExample,
  profileExample,
  successExample,
} from '../../core/swagger/examples';

@ApiTags('Superadmin')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@SuperAdminOnly()
@Controller('superadmin/admins')
export class UsersSuperAdminController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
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
}
