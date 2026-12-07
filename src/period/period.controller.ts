import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { PeriodService } from './period.service';
import { CreatePeriodDto } from './dto/create-period.dto';
import { UpdatePeriodDto } from './dto/update-period.dto';
import { PeriodValidationService } from './period-validation.service';
import { GlobalParametersPeriodsService } from '../global-parameters-periods/global-parameters-periods.service';
import { GlobalParametersService } from '../global-parameters/global-parameters.service';
import { CreateGlobalParametersPeriodDto } from '../global-parameters-periods/dto/create-global-parameters-period.dto';
import { AllowRoles, BILLING_ADMINS } from '../common/access/roles';

@Controller('periods')
export class PeriodController {
  constructor(
    private readonly periodService: PeriodService,
    private readonly periodValidationService: PeriodValidationService,
    private readonly globalParametersPeriodsService: GlobalParametersPeriodsService,
    private readonly globalParametersService: GlobalParametersService
  ) {}

  @AllowRoles(...BILLING_ADMINS)
  @Post('subperiods')
  createSubperiod(@Body() dto: any) {
    return this.periodService.createSubperiod(dto);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post()
  create(@Body() dto: CreatePeriodDto) {
    return this.periodService.create(dto);
  }

  @Get()
  findAll(@Query('tenantId') tenantId?: string, @Query('source') source?: string) {
    return this.periodService.findAll(tenantId, source);
  }

  @Get('active/current')
  async getActivePeriod() {
    return this.periodService.getActivePeriod();
  }

  @Get('active/tenant/:tenantId')
  async getActivePeriodByTenant(@Param('tenantId') tenantId: string, @Query('source') source?: string) {
    const actualTenantId = tenantId === 'null' ? null : tenantId;
    return this.periodService.getActivePeriodByTenant(actualTenantId, source);
  }

  @Get('active/source/:source')
  async getActivePeriodBySource(@Param('source') source: string) {
    return this.periodService.getActivePeriodBySource(source);
  }

  @Get('validation/check-active')
  async checkActivePeriodValidity() {
    const hasValid = await this.periodService.hasValidActivePeriod();
    return { hasValidActivePeriod: hasValid };
  }

  @Get('global-parameters')
  async getGlobalParameters() {
    return this.globalParametersService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.periodService.findOne(id);
  }

  @Get(':id/parameters')
  async getParametersByPeriod(@Param('id') periodId: string) {
    return this.globalParametersPeriodsService.findByPeriod(periodId);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdatePeriodDto) {
    return this.periodService.update(id, dto);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/deactivate')
  deactivate(@Param('id') id: string) {
    return this.periodService.deactivate(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/activate')
  activate(@Param('id') id: string) {
    return this.periodService.activate(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post(':id/parameters')
  async addParameter(@Param('id') periodId: string, @Body() body: any) {
    try {
      const parametersArray = body.parametros || [body];
      const results = [];
      
      for (const parameterData of parametersArray) {
        const dto: CreateGlobalParametersPeriodDto = {
          globalParameterId: parameterData.globalParameterId || parameterData.parametroId,
          periodId: periodId,
          value: parameterData.value || parameterData.valor,
          status: parameterData.status || 'ACTIVE'
        };
        
        const result = await this.globalParametersPeriodsService.create(dto);
        results.push(result);
      }
      
      return results;
    } catch (error) {
      throw error;
    }
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.periodService.remove(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete(':id/force')
  forceRemove(@Param('id') id: string) {
    return this.periodService.forceRemove(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post('validation/validate-expiry')
  async validateExpiry() {
    await this.periodValidationService.validateActivePeriodExpiry();
    return { message: 'Validación de vigencia completada' };
  }
}
