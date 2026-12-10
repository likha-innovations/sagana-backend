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
import { AdminOnly } from '../../core/decorators/admin-only.decorator';
import { Audit } from '../../core/decorators/audit.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import type { RequestUser } from '../../core/types/auth.types';
import { UsersService } from './users.service';
import { UpdateOperatorStatusDto } from './dto/update-operator-status.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import {
  ApiErrorExample,
  profileExample,
  successExample,
} from '../../core/swagger/examples';

@ApiTags('Users')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@Controller()
export class UsersAdminController {
  constructor(private readonly usersService: UsersService) {}

  @AdminOnly()
  @Get('operators')
  @ApiQuery({
    name: 'barangayId',
    required: false,
    description: 'Optional barangay filter (superadmin only)',
  })
  @ApiOperation({
    summary: '[Admin] List barangay operators',
    description:
      'Returns operator profiles in the admin’s assigned barangay, newest first.',
  })
  @ApiResponse({
    status: 200,
    description: 'Operators retrieved successfully.',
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
    'Admin access and barangay assignment required.',
    'Admin access required',
  )
  getOperators(
    @CurrentUser() user: RequestUser,
    @Query('barangayId') barangayId?: string,
  ) {
    return this.usersService.getOperators(user, barangayId);
  }

  @AdminOnly()
  @Patch('operators/:id')
  @ApiOperation({
    summary: '[Admin] Update operator profile',
    description:
      'Updates an operator’s firstName, lastName, and birthday in the admin’s assigned barangay and syncs name changes to Clerk.',
  })
  @ApiParam({
    name: 'id',
    description: 'Operator Clerk User ID',
    example: 'user_123',
  })
  @ApiBody({
    type: UpdateProfileDto,
    examples: {
      update: {
        value: {
          firstName: 'Juan',
          lastName: 'Dela Cruz',
          birthday: '1995-05-05',
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Operator profile updated successfully.',
    content: {
      'application/json': { example: successExample(profileExample) },
    },
  })
  @ApiErrorExample(400, 'Validation failed.', 'Validation failed')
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
  @ApiErrorExample(
    404,
    'Operator not found in your barangay.',
    'Operator not found in your barangay',
  )
  updateOperatorProfile(
    @CurrentUser() user: RequestUser,
    @Param('id') operatorId: string,
    @Body() body: UpdateProfileDto,
  ) {
    return this.usersService.updateOperatorProfile(user, operatorId, body);
  }

  @AdminOnly()
  @Patch('operators/:id/status')
  @Audit({
    action: 'operator.status_update',
    entityType: 'user',
    description: 'Updated operator status',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Admin] Update operator status',
    description:
      'Updates the status of an operator in the admin’s assigned barangay (active or suspended).',
  })
  @ApiParam({
    name: 'id',
    description: 'Operator Clerk User ID',
    example: 'user_123',
  })
  @ApiBody({
    type: UpdateOperatorStatusDto,
    examples: {
      suspend: { value: { status: 'suspended' } },
      activate: { value: { status: 'active' } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Operator status updated successfully.',
    content: {
      'application/json': { example: successExample(profileExample) },
    },
  })
  @ApiErrorExample(400, 'Validation failed.', 'Validation failed')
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
  @ApiErrorExample(
    404,
    'Operator not found in your barangay.',
    'Operator not found in your barangay',
  )
  updateOperatorStatus(
    @CurrentUser() user: RequestUser,
    @Param('id') operatorId: string,
    @Body() body: UpdateOperatorStatusDto,
  ) {
    return this.usersService.updateOperatorStatus(
      user,
      operatorId,
      body.status,
    );
  }

  @AdminOnly()
  @Delete('operators/:id')
  @Audit({
    action: 'operator.delete',
    entityType: 'user',
    description: 'Deleted operator',
  })
  @ApiOperation({
    summary: '[Admin] Delete an operator',
    description:
      'Hard-deletes an operator in the admin’s assigned barangay from Clerk and PostgreSQL.',
  })
  @ApiParam({
    name: 'id',
    description: 'Operator Clerk User ID',
    example: 'user_123',
  })
  @ApiResponse({
    status: 200,
    description: 'Operator deleted successfully.',
    content: {
      'application/json': {
        example: successExample({ id: 'user_123', deleted: true }),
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
    'Admin access and barangay assignment required.',
    'Admin access required',
  )
  @ApiErrorExample(
    404,
    'Operator not found in your barangay.',
    'Operator not found in your barangay',
  )
  deleteOperator(
    @CurrentUser() user: RequestUser,
    @Param('id') operatorId: string,
  ) {
    return this.usersService.deleteOperator(user, operatorId);
  }

  @Post('admin/change-password')
  @Audit({
    action: 'admin.change_password',
    entityType: 'user',
    description: 'Changed admin password',
    includeBody: false,
  })
  @ApiOperation({
    summary: '[Admin] Change password and activate pending admin account',
    description:
      'Sets newPassword in Clerk and flips admin status from pending to active. currentPassword is optional for pending first-login activation and required for active admins.',
  })
  @ApiBody({ type: ChangePasswordDto })
  @ApiResponse({
    status: 201,
    description: 'Password updated and admin account activated.',
    content: {
      'application/json': { example: successExample(profileExample) },
    },
  })
  @ApiErrorExample(
    400,
    'Current password incorrect or weak new password.',
    'Current password is incorrect',
  )
  @ApiErrorExample(
    401,
    'Authentication required.',
    'Authentication token missing',
  )
  @ApiErrorExample(403, 'Admin access required.', 'Admin access required')
  changePassword(
    @CurrentUser() user: RequestUser,
    @Body() body: ChangePasswordDto,
  ) {
    return this.usersService.changeAdminPassword(
      user,
      body.currentPassword,
      body.newPassword,
    );
  }
}
