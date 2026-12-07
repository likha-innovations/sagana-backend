import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { GlobalExceptionFilter } from '../../src/core/exceptions/global-exception.filter';
import { TransformResponseInterceptor } from '../../src/core/interceptors/transform-response.interceptor';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { MqttService } from '../../src/infrastructure/mqtt/mqtt.service';

export interface MqttMock {
  publish: jest.Mock;
  subscribe: jest.Mock;
  onMessage: jest.Mock;
  onModuleInit: jest.Mock;
  onModuleDestroy: jest.Mock;
}

export interface E2eAppContext {
  app: INestApplication<App>;
  prisma: PrismaService;
  mqttMock: MqttMock;
}

export async function createE2eApp(): Promise<E2eAppContext> {
  const mqttMock: MqttMock = {
    publish: jest.fn(),
    subscribe: jest.fn(),
    onMessage: jest.fn(),
    onModuleInit: jest.fn(),
    onModuleDestroy: jest.fn(),
  };

  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MqttService)
    .useValue(mqttMock)
    .compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>({
    rawBody: true,
  });
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new TransformResponseInterceptor());
  await app.init();

  const prisma = app.get(PrismaService);
  return { app, prisma, mqttMock };
}

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "notifications",
      "sensor_readings",
      "sensors",
      "composting_phases",
      "batch_feedstocks",
      "feedstocks",
      "compost_batches",
      "machines",
      "users",
      "barangays"
    RESTART IDENTITY CASCADE
  `);
}

export async function seedBaseData(prisma: PrismaService) {
  const barangayA = await prisma.barangay.create({
    data: { name: 'Barangay Alpha', code: 'BRGY-AAA', status: 'active' },
  });
  const barangayB = await prisma.barangay.create({
    data: { name: 'Barangay Beta', code: 'BRGY-BBB', status: 'active' },
  });

  const adminA = await prisma.user.create({
    data: {
      id: 'user_e2e_admin_a',
      barangayId: barangayA.id,
      firstName: 'Admin',
      lastName: 'Alpha',
      email: 'admin.a@e2e.test',
      role: 'admin',
      status: 'active',
      verificationStatus: 'verified',
    },
  });

  const operatorA = await prisma.user.create({
    data: {
      id: 'user_e2e_operator_a',
      barangayId: barangayA.id,
      firstName: 'Operator',
      lastName: 'Alpha',
      email: 'operator.a@e2e.test',
      role: 'operator',
      status: 'active',
      verificationStatus: 'verified',
    },
  });

  const operatorB = await prisma.user.create({
    data: {
      id: 'user_e2e_operator_b',
      barangayId: barangayB.id,
      firstName: 'Operator',
      lastName: 'Beta',
      email: 'operator.b@e2e.test',
      role: 'operator',
      status: 'active',
      verificationStatus: 'verified',
    },
  });

  const machineA = await prisma.machine.create({
    data: {
      barangayId: barangayA.id,
      macAddress: 'AA:BB:CC:DD:EE:01',
      name: 'Machine Alpha',
      status: 'online',
    },
  });

  const machineB = await prisma.machine.create({
    data: {
      barangayId: barangayB.id,
      macAddress: 'AA:BB:CC:DD:EE:02',
      name: 'Machine Beta',
      status: 'online',
    },
  });

  return {
    barangayA,
    barangayB,
    adminA,
    operatorA,
    operatorB,
    machineA,
    machineB,
  };
}
