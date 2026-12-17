import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { Contract } from '../contract/entities/contract.entity';
import { OnpremLicensesController } from './onprem-licenses.controller';
import { OnpremLicensesService } from './onprem-licenses.service';

@Module({
  imports: [TypeOrmModule.forFeature([Contract]), JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [OnpremLicensesController],
  providers: [OnpremLicensesService, AdminAuthorizaGuard],
})
export class OnpremLicensesModule {}
