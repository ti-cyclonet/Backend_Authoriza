import { Controller, Get, Post, Body, Patch, Param, Delete, Req } from '@nestjs/common';
import { CreateCustomerParametersPeriodDto } from './dto/create-customer-parameters-period.dto';
import { UpdateCustomerParametersPeriodDto } from './dto/update-customer-parameters-period.dto';
import { CustomerParametersPeriodsService } from './customer-parameters-periods.service';
import { AllowRoles, ACCOUNT_ADMINS, PLATFORM_ADMIN } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';


@Controller('customer-parameters-periods')
export class CustomerParametersPeriodsController {
  constructor(
    private readonly service: CustomerParametersPeriodsService,
    private readonly scope: AccountScope,
  ) {}

  @AllowRoles(...PLATFORM_ADMIN)
  @Post()
  create(@Body() dto: CreateCustomerParametersPeriodDto) {
    return this.service.create(dto);
  }

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Get('parameter/:paramId')
  findByParameter(@Param('paramId') paramId: string) {
    return this.service.findByParameter(paramId);
  }

  @Get('period/:periodId')
  findByPeriod(@Param('periodId') periodId: string) {
    return this.service.findByPeriod(periodId);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCustomerParametersPeriodDto) {
    return this.service.update(id, dto);
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Patch(':id/value')
  async updateValue(@Param('id') id: string, @Body() body: { value: string }, @Req() req: any) {
    await this.scope.assertCustomerParameterPeriodInAccount(req, id);
    return this.service.update(id, { value: body.value });
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Patch(':id/status')
  async updateStatus(@Param('id') id: string, @Body() body: { status: string }, @Req() req: any) {
    await this.scope.assertCustomerParameterPeriodInAccount(req, id);
    return this.service.update(id, { status: body.status });
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
