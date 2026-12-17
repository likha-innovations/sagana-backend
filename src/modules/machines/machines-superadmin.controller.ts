import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Audit } from '../../core/decorators/audit.decorator';
import { CurrentUserId } from '../../core/decorators/current-user.decorator';
import { SuperAdminOnly } from '../../core/decorators/superadmin-only.decorator';
import {
  ApiErrorExample,
  machineExample,
  successExample,
} from '../../core/swagger/examples';
import { MachinesService } from './machines.service';
import { SuperadminRegisterMachineDto } from './dto/superadmin-register-machine.dto';

@ApiTags('Machines')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@SuperAdminOnly()
@Controller('superadmin/machines')
export class MachinesSuperAdminController {
  constructor(private readonly machinesService: MachinesService) {}

  @Post()
  @Audit({
    action: 'machine.register',
    entityType: 'machine',
    description: 'Registered and allocated machine',
    includeBody: true,
  })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: '[Superadmin] Register and allocate a machine',
    description:
      'Registers a machine by MAC address and allocates it to a target barangay.',
  })
  @ApiBody({
    type: SuperadminRegisterMachineDto,
    examples: {
      register: {
        value: {
          macAddress: 'AA:BB:CC:DD:EE:FF',
          barangayId: 'B-7K9P',
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Machine registered and allocated.',
    content: {
      'application/json': { example: successExample(machineExample) },
    },
  })
  @ApiErrorExample(
    400,
    'Invalid MAC address or barangayId.',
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
  @ApiErrorExample(
    409,
    'Machine with this MAC address is already registered.',
    'Machine with this MAC address is already registered',
  )
  register(
    @CurrentUserId() userId: string,
    @Body() dto: SuperadminRegisterMachineDto,
  ) {
    return this.machinesService.registerForSuperAdmin(userId, dto);
  }
}
