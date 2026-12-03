import { UseGuards } from '@nestjs/common';
import { SuperAdminGuard } from '../guards/superadmin.guard';

export const SuperAdminOnly = () => UseGuards(SuperAdminGuard);
