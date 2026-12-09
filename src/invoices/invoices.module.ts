import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InvoicesService } from './invoices.service';
import { InvoicesController } from './invoices.controller';
import { PublicInvoicesController } from './public-invoices.controller';
import { InvoiceGeneratorService } from './invoice-generator.service';
import { InvoiceSweepService } from './invoice-sweep.service';
import { InvoiceLifecycleCron } from './invoice-lifecycle.cron';
import { Invoice } from './entities/invoice.entity';
import { Contract } from '../contract/entities/contract.entity';
import { GlobalParametersPeriods } from '../global-parameters-periods/entities/global-parameters-periods.entity';
import { GlobalParametersForInvoices } from '../global-parameters-invoices/entities/global-parameters-for-invoices.entity';
import { EntityCodesModule } from '../entity-codes/entity-codes.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { User } from '../users/entities/user.entity';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { InvoiceNumbering } from './numbering/invoice-numbering.entity';
import { InvoiceNumberingService } from './numbering/invoice-numbering.service';
import { InvoiceNumberingController } from './numbering/invoice-numbering.controller';
import { InternalOrAdminGuard } from '../notifications/guards/internal-or-admin.guard';
import { StorePurchase } from './store/store-purchase.entity';
import { StorePurchasesService } from './store/store-purchases.service';
import { StorePurchasesController } from './store/store-purchases.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Invoice, InvoiceNumbering, StorePurchase, Contract, GlobalParametersPeriods, GlobalParametersForInvoices, UserDependency, User]),
    EntityCodesModule,
    NotificationsModule,
    CloudinaryModule,
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [InvoicesController, PublicInvoicesController, InvoiceNumberingController, StorePurchasesController],
  providers: [InvoicesService, StorePurchasesService, InvoiceNumberingService, InvoiceGeneratorService, InvoiceSweepService, InvoiceLifecycleCron, InternalOrAdminGuard],
  // JwtModule + guard exportados para SweepModule (mismo control de acceso)
  exports: [InvoicesService, InvoiceGeneratorService, InvoiceSweepService, JwtModule, InternalOrAdminGuard]
})
export class InvoicesModule {}