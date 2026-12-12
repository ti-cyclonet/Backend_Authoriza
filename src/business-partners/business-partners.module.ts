import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { Invoice } from '../invoices/entities/invoice.entity';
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
    TypeOrmModule.forFeature([BusinessPartner, PartnerCommissionPolicy, PartnerReferral, PartnerCommissionInstallment, PartnerLiquidation, Contract, Invoice]),
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [BusinessPartnersController, PartnerLiquidationsController],
  providers: [BusinessPartnersService, PartnerLiquidationsService, AdminAuthorizaGuard, InternalKeyGuard],
  exports: [BusinessPartnersService, PartnerLiquidationsService],
})
export class BusinessPartnersModule {}
