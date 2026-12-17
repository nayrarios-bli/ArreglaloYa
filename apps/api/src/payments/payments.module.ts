import { Module } from '@nestjs/common';
import { AuthModule } from '../modules/auth/auth.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PaymentsBudgetController } from './payments.controller.js';
import { BudgetService } from './budget.service.js';

@Module({
  imports: [AuthModule],
  controllers: [PaymentsController, PaymentsBudgetController],
  providers: [PaymentsService, BudgetService],
})
export class PaymentsModule {}
