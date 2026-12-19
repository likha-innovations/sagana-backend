import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { DatabaseModule } from './infrastructure/database/database.module';
import { validate } from './core/config/env.validation';
import { LoggerModule } from './core/logger/logger.module';
import { UsersModule } from './modules/users/users.module';
import { MqttModule } from './infrastructure/mqtt/mqtt.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import { MachinesModule } from './modules/machines/machines.module';
import { BarangaysModule } from './modules/barangays/barangays.module';
import { FeedstocksModule } from './modules/feedstocks/feedstocks.module';
import { APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ClerkAuthGuard } from './core/guards/clerk-auth.guard';
import { AuditInterceptor } from './core/interceptors/audit.interceptor';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { BatchesModule } from './modules/batches/batches.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { MethaneModule } from './modules/methane/methane.module';
import { PredictionsModule } from './modules/predictions/predictions.module';
import { ZodValidationPipe } from 'nestjs-zod';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.development', '.env'],
      validate,
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),
    DatabaseModule,
    LoggerModule,
    MqttModule,
    TelemetryModule,
    UsersModule,
    BarangaysModule,
    MachinesModule,
    FeedstocksModule,
    BatchesModule,
    NotificationsModule,
    WebhooksModule,
    AuditLogsModule,
    MethaneModule,
    PredictionsModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ClerkAuthGuard,
    },
    {
      provide: APP_PIPE,
      useClass: ZodValidationPipe,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule {}
