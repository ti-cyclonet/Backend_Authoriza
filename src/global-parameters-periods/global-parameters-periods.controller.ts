import { Controller, Get, Post, Body, Param, Patch, Delete } from '@nestjs/common';
import { GlobalParametersPeriodsService } from './global-parameters-periods.service';
import { CreateGlobalParametersPeriodDto } from './dto/create-global-parameters-period.dto';
import { UpdateGlobalParametersPeriodDto } from './dto/update-global-parameters-period.dto';
import { AllowRoles, BILLING_ADMINS } from '../common/access/roles';

@Controller('global-parameters-periods')
export class GlobalParametersPeriodsController {
  constructor(private readonly service: GlobalParametersPeriodsService) {}

  @AllowRoles(...BILLING_ADMINS)
  @Post()
  create(@Body() dto: CreateGlobalParametersPeriodDto) {
    return this.service.create(dto);
  }

  @Get('active')
  findActiveParameters() {
    return this.service.findActiveParameters();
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

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateGlobalParametersPeriodDto) {
    console.log(`[AUTHORIZA] PATCH /global-parameters-periods/${id}`, dto);
    const result = this.service.update(id, dto);
    console.log(`[AUTHORIZA] Update result:`, result);
    return result;
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
