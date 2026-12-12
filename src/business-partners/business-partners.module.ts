import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { Contract } from '../contract/entities/contract.entity';
import {
  BusinessPartner, PartnerCommissionInstallment, PartnerCommissionPolicy, PartnerReferral,
} from './entities/business-partner.entity';
import { BusinessPartnersService } from './business-partners.service';
import { BusinessPartnersController } from './business-partners.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([BusinessPartner, PartnerCommissionPolicy, PartnerReferral, PartnerCommissionInstallment, Contract]),
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [BusinessPartnersController],
  providers: [BusinessPartnersService, AdminAuthorizaGuard],
  exports: [BusinessPartnersService],
})
export class BusinessPartnersModule {}
