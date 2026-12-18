import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { Contract } from '../contract/entities/contract.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { OnpremInstallerDownload } from './onprem-installer-download.entity';
import { OnpremTrialLicense } from './onprem-trial-license.entity';
import { OnpremTrialInstallerDownload } from './onprem-trial-installer-download.entity';
import { OnpremTrialsService } from './onprem-trials.service';
import { OnpremLicensesController } from './onprem-licenses.controller';
import { OnpremLicensesService } from './onprem-licenses.service';
import { INSTALLER_STORE, OnpremInstallersService, S3InstallerStore } from './onprem-installers.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Contract, Invoice, OnpremInstallerDownload, OnpremTrialLicense, OnpremTrialInstallerDownload]),
    JwtModule.register({ secret: jwtConstants.secret }),
  ],
  controllers: [OnpremLicensesController],
  providers: [
    OnpremLicensesService,
    OnpremInstallersService,
    OnpremTrialsService,
    { provide: INSTALLER_STORE, useClass: S3InstallerStore },
    AdminAuthorizaGuard,
  ],
})
export class OnpremLicensesModule {}
