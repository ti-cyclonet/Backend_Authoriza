import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { Invoice } from '../invoices/entities/invoice.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../user-roles/entities/user-role.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodesModule } from '../entity-codes/entity-codes.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PartnerAccessService } from './partner-access.service';
import { Contract } from '../contract/entities/contract.entity';
import {
  BusinessPartner, PartnerCommissionInstallment, PartnerCommissionPolicy, PartnerLiquidation, PartnerReferral,
} from './entities/business-partner.entity';
import { PartnerLiquidationsService } from './partner-liquidations.service';
import { PartnerLiquidationsController } from './partner-liquidations.controller';
import { BusinessPartnersService } from './business-partners.service';
import { BusinessPartnersController } from './business-partners.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([BusinessPartner, PartnerCommissionPolicy, PartnerReferral, PartnerCommissionInstallment, PartnerLiquidation, Contract, Invoice, User, UserRole, Rol]),
    JwtModule.register({ secret: jwtConstants.secret }),
    EntityCodesModule,
    NotificationsModule,
  ],
  controllers: [BusinessPartnersController, PartnerLiquidationsController],
  providers: [BusinessPartnersService, PartnerLiquidationsService, PartnerAccessService, AdminAuthorizaGuard, InternalKeyGuard],
  exports: [BusinessPartnersService, PartnerLiquidationsService],
})
export class BusinessPartnersModule {}
