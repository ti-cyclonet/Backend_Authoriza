import { Controller, Get, Post, Body, Param, Delete, Patch, Query, UseGuards, Request } from '@nestjs/common';
import { UserDependenciesService } from './user-dependencies.service';
import { CreateUserDependencyDto } from './dto/create-user-dependency.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllowRoles, ACCOUNT_ADMINS, PLATFORM_ADMIN } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';

// Sin guard, cualquiera sin sesion podia forjar/borrar/listar relaciones de
// dependencia de cualquier cuenta (el guard global de main.ts esta
// deshabilitado y este controller nunca aplico el suyo propio).
/** Dependientes de una cuenta: el administrador de la cuenta solo ve y toca los suyos. */
@Controller('user-dependencies')
@UseGuards(JwtAuthGuard)
@AllowRoles(...ACCOUNT_ADMINS)
export class UserDependenciesController {
  constructor(
    private readonly userDependenciesService: UserDependenciesService,
    private readonly scope: AccountScope,
  ) {}

  @Post()
  create(@Body() createUserDependencyDto: CreateUserDependencyDto, @Request() req) {
    this.scope.assertAccount(req, createUserDependencyDto.principalUserId);
    return this.userDependenciesService.create(createUserDependencyDto);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get()
  findAll() {
    return this.userDependenciesService.findAll();
  }

  @Get('principal/:principalUserId')
  findDependentsByPrincipal(@Param('principalUserId') principalUserId: string, @Request() req) {
    this.scope.assertAccount(req, principalUserId);
    return this.userDependenciesService.findDependentsByPrincipal(principalUserId);
  }

  @Get('principal/:principalUserId/roles')
  async findDependentsWithRoles(
    @Param('principalUserId') principalUserId: string,
    @Request() req,
    @Query('contractId') contractId?: string,
  ) {
    this.scope.assertAccount(req, principalUserId);
    if (contractId) await this.scope.assertContractInAccount(req, contractId);
    return this.userDependenciesService.findDependentsWithRoles(principalUserId, contractId);
  }

  @Get('dependent/:dependentUserId')
  async findPrincipalsByDependent(@Param('dependentUserId') dependentUserId: string, @Request() req) {
    await this.scope.assertUserInAccount(req, dependentUserId);
    return this.userDependenciesService.findPrincipalsByDependent(dependentUserId);
  }

  @Patch(':id/deactivate')
  async deactivate(@Param('id') id: string, @Request() req) {
    await this.scope.assertDependencyInAccount(req, id);
    return this.userDependenciesService.deactivate(id);
  }

  @Patch(':id/signer')
  async updateSigner(@Param('id') id: string, @Body('isAuthorizedSigner') isAuthorizedSigner: boolean, @Request() req) {
    await this.scope.assertDependencyInAccount(req, id);
    return this.userDependenciesService.updateSigner(id, isAuthorizedSigner);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Request() req) {
    await this.scope.assertDependencyInAccount(req, id);
    return this.userDependenciesService.remove(id);
  }
}