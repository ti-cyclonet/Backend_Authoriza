import { Controller, Get, Post, Body, Delete } from '@nestjs/common';
import { GlobalParametersForInvoicesService } from './global-parameters-for-invoices.service';
import { AllowRoles, BILLING_ADMINS } from '../common/access/roles';

@Controller('global-parameters-for-invoices')
export class GlobalParametersForInvoicesController {
  constructor(
    private readonly globalParametersForInvoicesService: GlobalParametersForInvoicesService,
  ) {}

  @Get()
  findAll() {
    return this.globalParametersForInvoicesService.findAll();
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post('bulk')
  createBulk(@Body() parametros: { globalParameterPeriodId: string }[]) {
    return this.globalParametersForInvoicesService.createBulk(parametros);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete('all')
  removeAll() {
    return this.globalParametersForInvoicesService.removeAll();
  }
}