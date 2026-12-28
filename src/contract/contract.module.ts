import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Contract } from './entities/contract.entity';
import { ContractService } from './contract.service';
import { ContractController } from './contract.controller';
import { User } from 'src/users/entities/user.entity';
import { Package } from 'src/package/entities/package.entity';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { EntityCodesModule } from '../entity-codes/entity-codes.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { LogsModule } from '../logs/logs.module';
import { UserRolesModule } from '../user-roles/user-roles.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BusinessPartnersModule } from '../business-partners/business-partners.module';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([Contract, User, Package, UserDependency]),
    EntityCodesModule,
    CloudinaryModule,
    LogsModule,
    UserRolesModule,
    NotificationsModule,
    BusinessPartnersModule,
    // Para leer la sesión opcional en GET contracts/tenant/:tenantId (ruta pública).
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [ContractController],
  providers: [ContractService],
  exports: [TypeOrmModule, ContractService],
})
export class ContractModule {}
