import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersOperatorController } from './users-operator.controller';
import { UsersAdminController } from './users-admin.controller';
import { UsersSuperAdminController } from './users-superadmin.controller';

@Module({
  providers: [UsersService],
  controllers: [
    UsersOperatorController,
    UsersAdminController,
    UsersSuperAdminController,
  ],
  exports: [UsersService],
})
export class UsersModule {}
