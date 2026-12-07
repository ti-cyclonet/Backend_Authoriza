import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { CustomerParametersService } from './customer-parameters.service';
import { CreateCustomerParameterDto, UpdateCustomerParameterDto } from './dto/customer-parameter.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllowRoles, ACCOUNT_ADMINS, PLATFORM_ADMIN } from '../common/access/roles';

@UseGuards(JwtAuthGuard)
@Controller('customer-parameters')
export class CustomerParametersController {
  constructor(private readonly customerParametersService: CustomerParametersService) {}

  // El catálogo es compartido (tenantId null): InOut lo amplía desde Configuración.
  @AllowRoles(...ACCOUNT_ADMINS)
  @Post()
  createParameter(@Body() createDto: CreateCustomerParameterDto) {
    return this.customerParametersService.createParameter(createDto, null);
  }

  @Get()
  findAll() {
    return this.customerParametersService.findAll(null);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id')
  updateParameter(@Param('id') id: string, @Body() updateDto: UpdateCustomerParameterDto) {
    return this.customerParametersService.updateParameter(id, updateDto);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Delete(':id')
  deleteParameter(@Param('id') id: string) {
    return this.customerParametersService.deleteParameter(id);
  }
}