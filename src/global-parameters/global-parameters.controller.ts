import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { GlobalParametersService } from './global-parameters.service';
import { CreateGlobalParameterDto } from './dto/create-global-parameter.dto';
import { UpdateGlobalParameterDto } from './dto/update-global-parameter.dto';
import { AllowRoles, BILLING_ADMINS } from '../common/access/roles';

@Controller('global-parameters')
export class GlobalParametersController {
  constructor(private readonly service: GlobalParametersService) {}

  @Get('validate-name')
  validateName(@Query('name') name: string) {
    return this.service.validateName(name);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post()
  create(@Body() dto: CreateGlobalParameterDto) {
    return this.service.create(dto);
  }

  @Get('period/:periodId')
  findByPeriod(@Param('periodId') periodId: string) {
    return this.service.findByPeriod(periodId);
  }

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateGlobalParameterDto) {
    return this.service.update(id, dto);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
