import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { CommissionScheme, CommissionTier } from './entities/commission-scheme.entity';
import { CommissionsService } from './commissions.service';
import { CommissionsController } from './commissions.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([CommissionScheme, CommissionTier]),
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [CommissionsController],
  providers: [CommissionsService, AdminAuthorizaGuard, InternalKeyGuard],
  exports: [CommissionsService],
})
export class CommissionsModule {}
