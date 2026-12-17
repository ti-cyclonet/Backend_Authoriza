import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { UserDependenciesModule } from './user-dependencies/user-dependencies.module';
import { UsersModule } from './users/users.module';
import { QuoterModule } from './quoter/quoter.module';
import { TestimonialsModule } from './testimonials/testimonials.module';
import { PartnersModule } from './partners/partners.module';
import { CommissionsModule } from './commissions/commissions.module';
import { BusinessPartnersModule } from './business-partners/business-partners.module';
import { OnpremLicensesModule } from './onprem-licenses/onprem-licenses.module';
import { AuthModule } from './auth/auth.module';
import { RolesModule } from './roles/roles.module';
import { UserRolesModule } from './user-roles/user-roles.module';
import { MenuoptionsModule } from './menuoptions/menuoptions.module';
import { ApplicationsModule } from './applications/applications.module';
import { BasicDataModule } from './basic-data/basic-data.module';
import { NaturalPersonDataModule } from './natural-person-data/natural-person-data.module';
import { LegalEntityDataModule } from './legal-entity-data/legal-entity-data.module';
import { DocumentTypesModule } from './document-types/document-types.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { PackageModule } from './package/package.module';
import { ContractModule } from './contract/contract.module';
import { EinvoicingModule } from './einvoicing/einvoicing.module';
import { PeriodModule } from './period/period.module';
import { GlobalParametersForInvoicesModule } from './global-parameters-invoices/global-parameters-for-invoices.module';
import { GlobalParametersPeriodsModule } from './global-parameters-periods/global-parameters-periods.module';
import { GlobalParametersModule } from './global-parameters/global-parameters.module';
import { EntityCodesModule } from './entity-codes/entity-codes.module';
import { SweepModule } from './sweep/sweep.module';
import { InvoicesModule } from './invoices/invoices.module';
import { PotentialUsersModule } from './potential-users/potential-users.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PlatformCostsModule } from './platform-costs/platform-costs.module';
import { MailModule } from './mail/mail.module';

import { CustomerParametersModule } from './customer-parameters/customer-parameters.module';
import { CustomerParametersPeriodsModule } from './customer-parameters-periods/customer-parameters-periods.module';
import { UsageLimitVariablesModule } from './usage-limit-variables/usage-limit-variables.module';
import { APP_GUARD } from '@nestjs/core';
import { SessionOrInternalGuard } from './auth/guards/session-or-internal.guard';
import { AllowRolesGuard } from './common/access/allow-roles.guard';
import { AccessModule } from './common/access/access.module';

@Module({
  imports: [
    AccessModule,
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.get<string>('DB_HOST', 'localhost'),
        port: parseInt(config.get<string>('DB_PORT', '5432')),
        username: config.get<string>('DB_USERNAME', 'postgres'),
        password: config.get<string>('DB_PASSWORD', ''),
        database: config.get<string>('DB_NAME', 'authoriza'),
        synchronize: true,
        // Consultas SQL solo con DB_LOGGING=true (depuración); si no, errores y advertencias
        logging: config.get<string>('DB_LOGGING') === 'true' ? true : ['error', 'warn'],
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        autoLoadEntities: true,
        ssl: config.get('DB_SSL') === 'true' ? { rejectUnauthorized: false } : false,
      }),
    }),
    AuthModule,
    UsersModule,
    QuoterModule,
    TestimonialsModule,
    PartnersModule,
    CommissionsModule,
    BusinessPartnersModule,
    // Licencias firmadas de InOut en sitio (servidor del cliente)
    OnpremLicensesModule,
    RolesModule,
    UserRolesModule,
    UserDependenciesModule,
    MenuoptionsModule,
    ApplicationsModule,
    BasicDataModule,
    NaturalPersonDataModule,
    LegalEntityDataModule,
    DocumentTypesModule,
    DashboardModule,
    PackageModule,
    ContractModule,
    EinvoicingModule,
    EntityCodesModule,
    GlobalParametersModule,
    PeriodModule,
    GlobalParametersForInvoicesModule,
    GlobalParametersPeriodsModule,
    InvoicesModule,
    SweepModule,
    CustomerParametersModule,
    CustomerParametersPeriodsModule,
    PotentialUsersModule,
    NotificationsModule,
    MailModule,
    UsageLimitVariablesModule,
    PlatformCostsModule,
  ],
  // Ninguna ruta responde sin sesión, clave interna o @Public() (ver la guarda);
  // después, @AllowRoles limita la ruta a ciertos roles (common/access/roles.ts).
  // El orden importa: la segunda usa el req.user que deja la primera.
  providers: [
    { provide: APP_GUARD, useClass: SessionOrInternalGuard },
    { provide: APP_GUARD, useClass: AllowRolesGuard },
  ],
})
export class AppModule {}