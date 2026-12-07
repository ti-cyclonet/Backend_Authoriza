import { Controller, Get, Post, Body, Param, Delete, Put, Patch, Request, Query, UseGuards } from '@nestjs/common';
import { UserRolesService } from './user-roles.service';
import { CreateUserRoleDto } from './dto/create-user-role.dto';
import { TransferAdminRoleDto } from './dto/transfer-admin-role.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllowRoles, ACCOUNT_ADMINS, PLATFORM_ADMIN } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';

// Sin guard, cualquiera sin sesion podia asignarse a si mismo cualquier rol
// (p. ej. adminInout) bajo el contrato de otro cliente (el guard global de
// main.ts esta deshabilitado y este controller nunca aplico el suyo propio).
/**
 * Roles de los usuarios de una cuenta. El administrador de la cuenta (desde
 * InOut) solo toca usuarios y contratos de su cuenta (AccountScope).
 */
@Controller('user-roles')
@UseGuards(JwtAuthGuard)
@AllowRoles(...ACCOUNT_ADMINS)
export class UserRolesController {
  constructor(
    private readonly userRolesService: UserRolesService,
    private readonly scope: AccountScope,
  ) {}

  @AllowRoles(...PLATFORM_ADMIN)
  @Post()
  create(@Body() createUserRoleDto: CreateUserRoleDto) {
    return this.userRolesService.create(createUserRoleDto);
  }

  @Post('assign')
  async assignRole(@Body() createUserRoleDto: CreateUserRoleDto, @Request() req) {
    await this.assertUserAndContract(req, createUserRoleDto.userId, createUserRoleDto.contractId);
    return this.userRolesService.assignRole(createUserRoleDto);
  }

  @Get('user/:userId')
  async findByUser(@Param('userId') userId: string, @Request() req) {
    await this.scope.assertUserInAccount(req, userId);
    return this.userRolesService.findByUser(userId);
  }

  @Get('availability/:contractId')
  async getRoleAvailability(@Param('contractId') contractId: string, @Request() req) {
    await this.scope.assertContractInAccount(req, contractId);
    return this.userRolesService.getRoleAvailability(contractId);
  }

  @Get('assigned-count/:contractId/:roleId')
  async getAssignedCount(
    @Param('contractId') contractId: string,
    @Param('roleId') roleId: string,
    @Request() req,
  ) {
    await this.scope.assertContractInAccount(req, contractId);
    return this.userRolesService.getAssignedCountByContractAndRole(contractId, roleId);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get()
  findAll() {
    return this.userRolesService.findAll();
  }

  @Delete(':userId/:roleId')
  async remove(
    @Param('userId') userId: string,
    @Param('roleId') roleId: string,
    @Request() req,
    @Query('contractId') contractId?: string,
  ) {
    await this.assertUserAndContract(req, userId, contractId);
    return this.userRolesService.removeRole(userId, roleId, contractId);
  }

  @Delete('unassign/:userId/:roleId')
  async unassignRole(
    @Param('userId') userId: string,
    @Param('roleId') roleId: string,
    @Request() req,
    @Query('contractId') contractId?: string,
  ) {
    await this.assertUserAndContract(req, userId, contractId);
    return this.userRolesService.removeRole(userId, roleId, contractId);
  }

  @Post('transfer-admin')
  async transferAdminRole(@Request() req, @Body() dto: TransferAdminRoleDto) {
    await this.scope.assertContractInAccount(req, dto.contractId);
    return this.userRolesService.transferAdminRole(req.user.id, dto.newAdminEmail, dto.contractId);
  }

  /**
   * El usuario es de la cuenta y, si se indica contrato, también lo es. Un
   * administrador de cuenta no puede quitarse o darse roles a sí mismo fuera de
   * su cuenta, ni tocar los roles que otra cuenta le dio a ese usuario.
   */
  private async assertUserAndContract(req: any, userId: string, contractId?: string) {
    await this.scope.assertUserInAccount(req, userId);
    if (contractId) await this.scope.assertContractInAccount(req, contractId);
  }
}