import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, Req } from '@nestjs/common';
import { CustomerParametersService, ParameterScope } from './customer-parameters.service';
import { CreateCustomerParameterDto, UpdateCustomerParameterDto } from './dto/customer-parameter.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllowRoles, ACCOUNT_ADMINS, isPlatformAdmin } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';

/**
 * Catálogo de parámetros de clientes. Los compartidos (tenantId null) los
 * crea la administración de Authoriza; lo que crea una cuenta (InOut, desde
 * Configuración) queda solo para esa cuenta.
 */
@UseGuards(JwtAuthGuard)
@Controller('customer-parameters')
export class CustomerParametersController {
  constructor(
    private readonly customerParametersService: CustomerParametersService,
    private readonly accountScope: AccountScope,
  ) {}

  private scope(req: any): ParameterScope {
    return { account: this.accountScope.accountOf(req), platformAdmin: isPlatformAdmin(req) };
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Post()
  createParameter(@Body() createDto: CreateCustomerParameterDto, @Req() req: any) {
    return this.customerParametersService.createParameter(createDto, this.scope(req));
  }

  @Get()
  findAll(@Req() req: any) {
    return this.customerParametersService.findAll(this.scope(req));
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Patch(':id')
  updateParameter(@Param('id') id: string, @Body() updateDto: UpdateCustomerParameterDto, @Req() req: any) {
    return this.customerParametersService.updateParameter(id, updateDto, this.scope(req));
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Delete(':id')
  deleteParameter(@Param('id') id: string, @Req() req: any) {
    return this.customerParametersService.deleteParameter(id, this.scope(req));
  }
}
