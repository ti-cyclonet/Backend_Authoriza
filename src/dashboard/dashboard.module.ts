import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewService } from './dashboard-overview.service';
import { DashboardCustomersService } from './dashboard-customers.service';
import { User } from '../users/entities/user.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { Contract } from '../contract/entities/contract.entity';
import { jwtConstants } from '../auth/constants';
import { EntityCodesModule } from '../entity-codes/entity-codes.module';
import { LogsModule } from '../logs/logs.module';
import { ActivityService } from './activity/activity.service';
import { EcosystemService } from './ecosystem/ecosystem.service';
import { ContractMonthlySnapshot, ContractPlanChange } from './ecosystem/ecosystem.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Invoice, Contract, ContractMonthlySnapshot, ContractPlanChange]),
    JwtModule.register({
      secret: jwtConstants.secret,
      signOptions: { expiresIn: '1h' },
    }),
    EntityCodesModule,
    LogsModule
  ],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardOverviewService, DashboardCustomersService, ActivityService, EcosystemService],
  exports: [DashboardService]
})
export class DashboardModule {}