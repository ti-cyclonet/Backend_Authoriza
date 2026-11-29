import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BasicData } from './entities/basic-data.entity';

import { User } from '../users/entities/user.entity';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { DocumentType } from '../document-types/entities/document-type.entity';
import { EinvoiceIssuer } from '../einvoicing/entities/einvoice-issuer.entity';
import { BasicDataService } from './basic-data.service';
import { BasicDataController } from './basic-data.controller';
import { BillingProfileService } from './billing-profile.service';
import { BillingProfileController } from './billing-profile.controller';

@Module({
  imports: [TypeOrmModule.forFeature([BasicData, User, UserDependency, DocumentType, EinvoiceIssuer])],
  providers: [BasicDataService, BillingProfileService],
  controllers: [BillingProfileController, BasicDataController],
  exports: [BasicDataService, BillingProfileService],
})
export class BasicDataModule {}
