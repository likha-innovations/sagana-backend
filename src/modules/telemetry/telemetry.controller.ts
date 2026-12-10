import { Controller, Post, Body, Param } from '@nestjs/common';
import { TelemetryService } from './telemetry.service';
import { PublishCommandDto } from './dto/publish-command.dto';
import { CurrentUserId } from '../../core/decorators/current-user.decorator';
import { Audit } from '../../core/decorators/audit.decorator';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { ApiErrorExample, successExample } from '../../core/swagger/examples';

@ApiTags('Telemetry')
@ApiErrorExample(500, 'Unexpected server error.', 'Internal server error')
@ApiBearerAuth()
@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  @Post('devices/:deviceId/command')
  @Audit({
    action: 'machine.command',
    entityType: 'machine',
    entityIdParam: 'deviceId',
    description: 'Sent command to machine',
    includeBody: true,
  })
  @ApiOperation({
    summary: '[Shared] Send a device command',
    description:
      'Publishes the supplied action and optional payload to the MQTT command topic for a non-removed machine in the caller’s barangay. Success indicates dispatch to the broker, not confirmation from the device. AERATION_CONFIG also persists the configuration.',
  })
  @ApiBody({
    type: PublishCommandDto,
    examples: { command: { value: { action: 'restart', payload: {} } } },
  })
  @ApiParam({
    name: 'deviceId',
    description: 'Device MAC address used in its MQTT topic.',
  })
  @ApiResponse({
    status: 201,
    description: 'Command dispatched to MQTT broker successfully.',
    content: {
      'application/json': {
        example: successExample({
          success: true,
          macAddress: 'AA:BB:CC:DD:EE:FF',
          action: 'restart',
          timestamp: '2026-10-10T00:00:00.000Z',
        }),
      },
    },
  })
  @ApiErrorExample(400, 'Invalid command.', 'Validation failed')
  @ApiErrorExample(
    401,
    'Authentication required.',
    'Authentication token missing',
  )
  @ApiErrorExample(
    403,
    'Caller does not belong to the machine barangay.',
    'You do not have permission to control this machine.',
  )
  @ApiErrorExample(404, 'Machine not found.', 'Machine not found')
  sendCommand(
    @CurrentUserId() userId: string,
    @Param('deviceId') deviceId: string,
    @Body() command: PublishCommandDto,
  ) {
    return this.telemetryService.sendCommandToDevice(userId, deviceId, command);
  }
}
