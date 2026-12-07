import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Query,
  Patch,
  Put,
  Request,
  Res,
  ParseUUIDPipe,
  UsePipes,
  ValidationPipe,
  Delete,
  BadRequestException,
  NotFoundException,
  DefaultValuePipe,
  ParseIntPipe,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllowRoles, ACCOUNT_ADMINS, PLATFORM_ADMIN } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';
import { Response } from 'express';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UserResponseDto } from './dto/user-response.dto';
import { plainToInstance } from 'class-transformer';
import { PaginationDto } from './dto/pagination.dto';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiBody,
  ApiResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { UpdateUserDto } from './dto/update-user.dto';
import { FindUsersDto } from './dto/find-users.dto';
import { CreateFullUserDto } from './dto/CreateFullUserDto';
import { CreateDependentUserDto } from './dto/create-dependent-user.dto';
import { UpdateNaturalPersonDataDto } from 'src/natural-person-data/dto/update-natural-person-data.dto';
import { BasicDataService } from 'src/basic-data/basic-data.service';
import { NaturalPersonDataService } from 'src/natural-person-data/natural-person-data.service';
import { LegalEntityDataService } from 'src/legal-entity-data/legal-entity-data.service';
import { IndependentUsersDto } from 'src/common/dtos/independent-user.dto';
import { PaginatedResponse } from 'src/common/dtos/paginated-response';
import { Public } from '../auth/decorators/public.decorator';

// Guard a nivel de controller: sin el, cualquiera sin sesion podia crear
// usuarios "full", asignarles roles o borrar/restaurar cuentas (el guard
// global de main.ts esta deshabilitado y este controller nunca aplico el
// suyo propio). verify-email queda @Public() porque se abre desde el correo
// sin sesion.
@ApiTags('Users')
@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly basicDataService: BasicDataService,
    private readonly naturalPersonService: NaturalPersonDataService,
    private readonly legalEntityService: LegalEntityDataService,
    private readonly scope: AccountScope,
  ) {}

  @AllowRoles(...PLATFORM_ADMIN)
  @Post()
  @ApiOperation({ summary: 'Create an user' })
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  /**
   * Sube la foto de perfil del usuario autenticado. Vive en Authoriza (BasicData)
   * y queda disponible para TODAS las apps del ecosistema. userId del JWT.
   */
  @UseGuards(JwtAuthGuard)
  @Post('me/avatar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload the authenticated user avatar (shared across apps)' })
  async uploadAvatar(@Request() req, @UploadedFile() file: Express.Multer.File) {
    return this.usersService.uploadAvatar(req.user.id, file);
  }

  /**
   * Avatar VIGENTE del usuario autenticado. El claim `image` del JWT se congela
   * al iniciar sesión; las apps consultan esto para reflejar un cambio hecho en
   * otra app sin tener que volver a entrar.
   */
  @UseGuards(JwtAuthGuard)
  @Get('me/avatar')
  @ApiOperation({ summary: 'Get the authenticated user current avatar (shared across apps)' })
  async getMyAvatar(@Request() req) {
    return { url: await this.usersService.getAvatarUrl({ id: req.user.id }) };
  }

  /**
   * Resumen de identidad (nombre/documento) de un usuario existente por
   * email, para precargar el formulario de "nuevo usuario" de otra app
   * (ej. InOut) cuando la persona ya está registrada en Authoriza y solo
   * falta asignarle un rol nuevo. Requiere sesión (guard de la clase):
   * expone datos personales, a diferencia de POST /auth/check-email.
   */
  @AllowRoles(...ACCOUNT_ADMINS)
  @Get('lookup-by-email')
  @ApiOperation({ summary: 'Get an existing user identity summary by email (authenticated)' })
  async lookupByEmail(@Query('email') email: string) {
    if (!email) throw new BadRequestException('Email requerido');
    return this.usersService.getUserSummaryByEmail(email);
  }

  /**
   * Perfil del usuario autenticado (para pantallas de "editar mi perfil" en
   * cualquier app, ej. Shotra). El id viene del JWT, nunca del cliente.
   */
  @Get('me')
  @ApiOperation({ summary: 'Get the authenticated user own profile' })
  async getMe(@Request() req) {
    return this.usersService.findOne(req.user.id);
  }

  /**
   * Autoservicio: el usuario autenticado actualiza sus propios datos de
   * persona natural (fecha de nacimiento, sexo, estado civil, teléfono,
   * nombres). Sin esto, esos datos solo se podían corregir desde el panel
   * de administración de Authoriza. Solo aplica a personas naturales, y
   * solo si el usuario ya tiene un registro de NaturalPersonData (creado en
   * su registro inicial).
   */
  @Patch('me')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Update the authenticated user own natural person data (self-service)' })
  async updateMe(@Request() req, @Body() dto: UpdateNaturalPersonDataDto) {
    return this.usersService.updateMyProfile(req.user.id, dto);
  }

  @AllowRoles(...ACCOUNT_ADMINS)
  @Post('full')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Create full user with nested data including document type' })
  async createFullUser(@Body() dto: CreateFullUserDto) {
    const user = await this.usersService.createFullUser(dto);
    return {
      id: user.id,
      message: 'User created successfully',
    };
  }

  /**
   * Crea un usuario dependiente del tenant en sesión (ej. desde el módulo
   * "Usuarios" de InOut) con un rol asignado. principalUserId y contractId
   * se toman del JWT del admin autenticado (tenantId/contractId), nunca del
   * body, para que no se pueda crear una dependencia sobre otro tenant.
   */
  @AllowRoles(...ACCOUNT_ADMINS)
  @Post('dependents')
  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @ApiOperation({ summary: 'Create a dependent user of the session tenant, with a role assigned' })
  async createDependentUser(@Request() req, @Body() dto: CreateDependentUserDto) {
    const principalUserId = req.user?.tenantId;
    const contractId = req.user?.contractId;
    if (!principalUserId || !contractId) {
      throw new BadRequestException(
        'No se pudo determinar el contrato de la sesión. Vuelve a iniciar sesión e intenta de nuevo.',
      );
    }
    return this.usersService.createDependentUser(dto, principalUserId, contractId);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get()
  @ApiOperation({ summary: 'Get all users, optionally including soft-deleted' })
  async findAll(
    @Query() findUsersDto: FindUsersDto,
  ): Promise<UserResponseDto[]> {
    const { dependentOnId, withDeleted, ...pagination } = findUsersDto;

    const includeDeleted = withDeleted === 'true';
    const users = await this.usersService.findAll(
      pagination,
      dependentOnId,
      includeDeleted,
    );

    return plainToInstance(UserResponseDto, users, {
      excludeExtraneousValues: true,
    });
  }

  @Public()
  @Get('verify-email')
  @ApiOperation({ summary: 'Verify user email with code' })
  async verifyEmail(
    @Query('email') email: string,
    @Query('code') code: string,
    @Res() res: Response,
  ) {
    let title: string;
    let message: string;
    let icon: string;
    let color: string;

    try {
      await this.usersService.verifyEmail(email, code);
      title = '¡Verificación exitosa!';
      message = 'Tu correo electrónico ha sido verificado correctamente. Se ha creado tu usuario en la suite <strong>CycloNet</strong> para usar las aplicaciones de la plataforma.';
      icon = '✅';
      color = '#2e7d32';
    } catch (err) {
      title = 'Verificación fallida';
      message = err.message || 'No se pudo verificar tu correo electrónico.';
      icon = '❌';
      color = '#c62828';
    }

    res.setHeader('Content-Type', 'text/html');
    return res.send(`<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;">
  <div style="background:#fff;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,0.1);max-width:500px;width:90%;text-align:center;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;">
      <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1774391294/branding/cyclonet_logo.png" alt="CycloNet" style="max-width:160px;" />
    </div>
    <div style="padding:40px 30px;">
      <div style="font-size:64px;margin-bottom:16px;">${icon}</div>
      <h1 style="color:${color};margin:0 0 16px;font-size:24px;">${title}</h1>
      <p style="color:#333;line-height:1.7;font-size:15px;">${message}</p>
      <hr style="border:none;border-top:1px solid #e0e0e0;margin:24px 0;">
      <p style="color:#888;font-size:14px;">Cierre esta ventana para finalizar.</p>
    </div>
    <div style="background:#1a237e;padding:16px;">
      <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; ${new Date().getFullYear()} CycloNet S.A.S. — Todos los derechos reservados</p>
    </div>
  </div>
</body>
</html>`);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Post(':id/send-verification')
  @ApiOperation({ summary: 'Send verification email to user' })
  async sendVerification(@Param('id', ParseUUIDPipe) id: string) {
    await this.usersService.sendVerificationEmail(id);
    return { message: 'Verification email sent' };
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get('check-username/:userName')
  @ApiOperation({ summary: 'Check if a username is taken' })
  async checkUsername(@Param('userName') userName: string) {
    const isTaken = await this.usersService.isUserNameTaken(userName);
    return { available: !isTaken };
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get('check-company-code/:companyCode')
  @ApiOperation({ summary: 'Check if a company code is taken' })
  async checkCompanyCode(@Param('companyCode') companyCode: string) {
    const isTaken = await this.usersService.isCompanyCodeTaken(companyCode);
    return { available: !isTaken };
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get('email/:email')
  @ApiOperation({ summary: 'Get user by email (with soft-deleted included)' })
  async findByEmail(@Param('email') email: string): Promise<UserResponseDto> {
    const user = await this.usersService.findByEmail(email);
    return plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get('without-dependency/:id')
  @ApiOperation({
    summary: 'List users excluding the one this user depends on',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'includeDeleted', required: false, type: Boolean })
  async getUsers(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('includeDeleted') includeDeleted: boolean,
  ) {
    return this.usersService.findAllExcludingUserThatThisUserDependsOn(
      id,
      includeDeleted,
    );
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Get('independent')
  @ApiOperation({ summary: 'Get all users without dependency' })
  async findIndependentUsers(
    @Query('withDeleted', new DefaultValuePipe(false)) withDeleted: boolean,
  ): Promise<UserResponseDto[]> {
    const users = await this.usersService.findAllWithoutDependency(withDeleted);

    return plainToInstance(UserResponseDto, users, {
      excludeExtraneousValues: true,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  async findOne(@Param('id') id: string, @Request() req): Promise<UserResponseDto> {
    await this.scope.assertUserInAccount(req, id);
    const user = await this.usersService.findOne(id);
    return plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Post(':id/assign-role')
  @ApiOperation({ summary: 'Assign a role to a user' })
  @ApiBody({ schema: { example: { roleId: 'uuid-of-role' } } })
  assignRole(@Param('id') id: string, @Body() body: { roleId: string }) {
    return this.usersService.assignRole(id, body.roleId);
  }

  @Post(':id/change-password')
  @ApiOperation({ summary: 'Change user password' })
  async changePassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangePasswordDto,
    @Request() req,
  ) {
    this.scope.assertSelf(req, id);
    return this.usersService.changePassword(
      id,
      dto.oldPassword,
      dto.newPassword,
    );
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Post(':id/reset-password')
  @ApiOperation({ summary: 'Reset user password to the generic one (admin)' })
  async resetPassword(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.resetPassword(id);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Put(':id')
  @ApiOperation({ summary: 'Update user data' })
  update(@Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.usersService.update(id, dto);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/toggle-status')
  @ApiOperation({ summary: 'Toggle user status between ACTIVE and INACTIVE' })
  toggleStatus(@Param('id') id: string) {
    return this.usersService.toggleStatus(id);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/set-authorized-signer')
  @ApiOperation({ summary: 'Set or unset user as authorized signer' })
  setAuthorizedSigner(
    @Param('id') id: string,
    @Body('isAuthorizedSigner') isAuthorizedSigner: boolean,
  ) {
    return this.usersService.setAuthorizedSigner(id, isAuthorizedSigner);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/status-with-dependents')
  @ApiOperation({ summary: 'Update status for user and its dependents' })
  async updateStatusAndDependents(
    @Param('id') id: string,
    @Body('status') status: string,
  ) {
    const allowedStatuses = [
      'ACTIVE',
      'INACTIVE',
      'UNCONFIRMED',
      'EXPIRING',
      'SUSPENDED',
      'DELINQUENT',
    ];
    if (!allowedStatuses.includes(status)) {
      throw new BadRequestException('Invalid status provided');
    }
    return this.usersService.updateStatusWithDependents(id, status);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Delete(':userId/roles')
  @ApiOperation({ summary: 'Remove role from user' })
  async removeUserRole(@Param('userId') userId: string) {
    const updatedUser = await this.usersService.removeRole(userId);
    return { message: 'Role removed successfully', user: updatedUser };
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/remove-dependency')
  @ApiOperation({ summary: 'Remove dependency relation from a user' })
  @ApiResponse({ status: 200, description: 'Dependency removed successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async removeUserDependency(@Param('id') id: string) {
    return this.usersService.removeDependency(id);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete a user' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('force') force: string,
  ) {
    const forceFlag = force === 'true';
    return this.usersService.remove(id, forceFlag);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/restore')
  @ApiOperation({ summary: 'Restore a soft-deleted user' })
  async restore(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.restore(id);
  }

  @AllowRoles(...PLATFORM_ADMIN)
  @Patch(':id/restore-with-dependents')
  @ApiOperation({ summary: 'Restore a soft-deleted user and its dependents' })
  async restoreWithDependents(@Param('id', ParseUUIDPipe) id: string) {
    await this.usersService.restore(id);
    await this.usersService.restoreDependents(id);
    return { message: `User '${id}' and dependents have been restored.` };
  }
}
