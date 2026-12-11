import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '../../core/guards/admin.guard';
import type { RequestUser } from '../../core/types/auth.types';
import { MethaneQuerySchema } from './dto/methane-query.dto';
import { MethaneController } from './methane.controller';
import type { MethaneService } from './methane.service';

describe('MethaneController', () => {
  const service = {
    getSummary: jest.fn(),
  };
  const controller = new MethaneController(
    service as unknown as MethaneService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('protects all routes with AdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, MethaneController) as
      unknown[] | undefined;
    expect(guards).toContain(AdminGuard);
  });

  it('forwards authenticated user and parsed query to MethaneService', async () => {
    const user: RequestUser = {
      id: 'user_admin_1',
      role: 'admin',
      barangayId: 'brgy_176',
      status: 'active',
    };
    const query = MethaneQuerySchema.parse({});
    await controller.getSummary(user, query);

    expect(query).toEqual({ baseline: 'managed_landfill' });
    expect(service.getSummary).toHaveBeenCalledWith(user, query);
  });

  it('rejects invalid baseline, status, and inverted date range', () => {
    expect(MethaneQuerySchema.safeParse({ baseline: 'invalid' }).success).toBe(
      false,
    );
    expect(MethaneQuerySchema.safeParse({ status: 'paused' }).success).toBe(
      false,
    );
    expect(
      MethaneQuerySchema.safeParse({
        startDate: '2026-10-10T00:00:00.000Z',
        endDate: '2026-10-01T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});
