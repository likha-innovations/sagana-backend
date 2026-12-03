import { UseGuards } from '@nestjs/common';
import { OperatorGuard } from '../guards/operator.guard';

export const OperatorOnly = () => UseGuards(OperatorGuard);
