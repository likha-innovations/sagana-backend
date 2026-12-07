import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../core/decorators/public.decorator';
import { ApiErrorExample, successExample } from '../../core/swagger/examples';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhooks')
@ApiErrorExample(
  500,
  'Webhook secret not configured or server error.',
  'CLERK_WEBHOOK_SIGNING_SECRET is not configured',
)
@Public()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post('clerk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '[Public] Receive Clerk admin webhooks',
    description:
      'Verifies Svix signatures and syncs admin user.created, user.updated, and hard-deletes admin user.deleted events.',
  })
  @ApiResponse({
    status: 200,
    description: 'Webhook processed.',
    content: {
      'application/json': {
        example: successExample({
          received: true,
          action: 'synced',
          userId: 'user_2bX9K4M2P7Q1',
        }),
      },
    },
  })
  @ApiErrorExample(
    400,
    'Missing raw body or invalid webhook signature.',
    'Invalid webhook signature',
  )
  handleClerkWebhook(@Req() req: RawBodyRequest<Request>) {
    return this.webhooksService.handleClerkWebhook(req.rawBody, req.headers);
  }
}
