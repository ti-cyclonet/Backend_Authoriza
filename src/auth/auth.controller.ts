import { Controller, Post, Body, Request, UseGuards, Get, Query, Res, Header, Req, BadRequestException } from '@nestjs/common';
import { Response, Request as ExpressRequest } from 'express';
import { AuthenticatedUser, AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { LoginDto } from './dto/login.dto';
import { SelfRegisterDto, VerifyRegistrationDto } from './dto/self-register.dto';
import { SelfRegistrationService } from './self-registration.service';
import { ContactRateLimitGuard } from '../common/guards/contact-rate-limit.guard';
import { PasswordAttemptsRateLimitGuard } from '../common/guards/password-attempts-rate-limit.guard';
import { MarketplaceClientService, MarketplaceRegisterInput } from './marketplace-client.service';
import { ConsentInput, requestMetaFrom } from '../consents/consents.service';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Public } from './decorators/public.decorator';
import { InternalOrAdminGuard } from '../notifications/guards/internal-or-admin.guard';
import { InternalKeyGuard, isInternalRequest } from '../common/guards/internal-key.guard';
import { UsersService } from '../users/users.service';
import { PasswordRecoveryService } from '../users/password-recovery.service';
import { BASE_APPS, BaseApp } from './base-apps';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly selfRegistrationService: SelfRegistrationService,
    private readonly marketplaceClientService: MarketplaceClientService,
    private readonly usersService: UsersService,
    private readonly passwordRecovery: PasswordRecoveryService,
  ) {}

  // ─── Clientes del MarketPlace de InOut (rol clienteInout del tenant) ───

  private requestMeta(req: ExpressRequest) {
    return requestMetaFrom(req);
  }

  /**
   * IP y navegador de quien acepta los documentos. Cuando la petición la hace
   * otra app del ecosistema (x-internal-key), la IP de la petición es la de su
   * servidor: esa app envía la del usuario en `consentMeta`. Sin la clave
   * interna se ignora (no se puede suplantar desde afuera).
   */
  private consentMeta(req: ExpressRequest, body: any) {
    const sent = body?.consentMeta;
    if (sent && isInternalRequest(req)) {
      return { ipAddress: sent.ipAddress || null, userAgent: sent.userAgent || null };
    }
    return requestMetaFrom(req);
  }

  @ApiOperation({ summary: 'MarketPlace: registrar (o vincular con su contraseña) un cliente del tenant; exige términos + habeas data' })
  @Public()
  @Post('marketplace/client/register')
  registerMarketplaceClient(@Body() body: MarketplaceRegisterInput, @Req() req: ExpressRequest) {
    return this.marketplaceClientService.register(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'MarketPlace: confirmar el correo con el código de 6 dígitos y vincular al tenant' })
  @Public()
  @Post('marketplace/client/verify')
  verifyMarketplaceClient(
    @Body() body: { tenantId: string; email: string; code: string } & ConsentInput,
    @Req() req: ExpressRequest,
  ) {
    return this.marketplaceClientService.verify(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'MarketPlace: iniciar sesión como cliente de un tenant específico' })
  @Public()
  @Post('marketplace/client/login')
  loginMarketplaceClient(@Body() body: { tenantId: string; email: string; password: string }) {
    return this.marketplaceClientService.login(body);
  }

  @ApiOperation({ summary: 'MarketPlace: perfil del cliente en sesión' })
  @UseGuards(JwtAuthGuard)
  @Get('marketplace/client/me')
  marketplaceClientProfile(@Request() req) {
    return this.marketplaceClientService.me(req.user);
  }

  @ApiOperation({ summary: 'MarketPlace: reenviar el código de confirmación de correo' })
  @Public()
  @Post('marketplace/client/resend-code')
  resendMarketplaceClientCode(@Body() body: { tenantId: string; email: string }) {
    return this.marketplaceClientService.resendCode(body);
  }

  @ApiOperation({ summary: 'Login user and return access token' })
  @Public()
  @Post('login')
  async login(
    @Body() loginDto: LoginDto,
  ): Promise<{ access_token: string; user: AuthenticatedUser } | { status: string; message: string }> {
    return this.authService.validateUser(loginDto);
  }

  @ApiOperation({ summary: 'Complete login with selected contract' })
  @Public()
  @Post('login/complete')
  async completeLogin(
    @Body() body: { email: string; applicationName: string; contractId: string; selectionToken?: string },
  ) {
    // Exige el selectionToken emitido por /auth/login tras validar la contraseña
    return this.authService.completeLoginWithSelection(body);
  }

  @ApiOperation({ summary: 'Get user profile' })
  @Get('profile')
  getProfile(@Request() req) {
    return req.user;
  }

  @ApiOperation({
    summary: 'Renew the session token (same role/tenant), even if it just expired, within the max session length',
  })
  @Public()
  @Post('renew')
  renew(@Req() req: ExpressRequest) {
    // Sin JwtAuthGuard: el token puede venir vencido (pestaña en segundo plano
    // o equipo suspendido más de 1 h). renewSessionFromToken verifica la firma
    // y aplica la duración máxima de la sesión.
    const auth = String(req.headers['authorization'] || '');
    return this.authService.renewSessionFromToken(auth.startsWith('Bearer ') ? auth.slice(7) : '');
  }

  @ApiOperation({
    summary: 'Switch to another app token using the current session (no password)',
  })
  @UseGuards(JwtAuthGuard)
  @Post('switch-app')
  async switchApp(
    @Request() req,
    @Body() body: { applicationName: string },
  ) {
    // El userId proviene del JWT vigente (req.user.id = payload.sub), no del body.
    return this.authService.switchApplication(req.user.id, body.applicationName);
  }

  @ApiOperation({ summary: 'Check if email exists in the system' })
  @Public()
  @Post('check-email')
  async checkEmail(@Body() body: { email: string }) {
    if (!body.email) {
      return { exists: false, message: 'Email requerido' };
    }
    const user = await this.authService.checkEmailExists(body.email);
    return {
      exists: !!user,
      userId: user?.id || null,
      message: user ? 'Este correo ya tiene una cuenta registrada.' : 'Email disponible.',
    };
  }

  // ─── ¿Olvidaste tu contraseña? (InOut, FactoNet, Authoriza, Magenta, Kotiza) ───

  @ApiOperation({ summary: 'Envía al correo un enlace para restablecer la contraseña (misma respuesta exista o no la cuenta)' })
  @Public()
  @UseGuards(PasswordAttemptsRateLimitGuard)
  @Post('forgot-password')
  async forgotPassword(@Body() body: { email: string; app?: string }) {
    return this.passwordRecovery.forgot(body?.email, body?.app);
  }

  @ApiOperation({ summary: 'Fija la nueva contraseña con el token del enlace (un solo uso, 1 hora)' })
  @Public()
  @UseGuards(PasswordAttemptsRateLimitGuard)
  @Post('reset-password')
  async resetPasswordWithToken(@Body() body: { token: string; newPassword: string }) {
    return this.passwordRecovery.reset(body?.token, body?.newPassword);
  }

  @ApiOperation({ summary: 'Get user access status by email (for external apps like Kiri)' })
  @Public()
  @Post('user-status')
  async getUserStatus(@Body() body: { email: string }) {
    if (!body.email) {
      return { exists: false, allowed: false, status: null };
    }
    return this.authService.getUserAccessStatus(body.email);
  }

  // ─── Credenciales para otras apps (solo servidor-a-servidor) ───
  // Authoriza es el único dueño de las contraseñas: Kiri valida y cambia
  // contraseñas a través de estos endpoints en vez de guardar las suyas.

  @ApiOperation({ summary: 'Interno: validar email + contraseña y estado de acceso (Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/verify-credentials')
  async verifyCredentials(@Body() body: { email: string; password: string }) {
    return this.authService.verifyCredentials(body?.email, body?.password);
  }

  @ApiOperation({ summary: 'Interno: fijar contraseña por email (cambio con la actual, o reset validado por la app)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/set-password')
  async setPassword(@Body() body: { email: string; newPassword: string; currentPassword?: string }) {
    return this.usersService.setPasswordByEmail(body?.email, body?.newPassword, body?.currentPassword);
  }

  @ApiOperation({ summary: 'Interno: registra la aceptación de términos y tratamiento de datos de un usuario existente (Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/consents')
  async recordConsents(@Body() body: { email: string; application?: string; source?: string } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.recordAppConsents(body, this.consentMeta(req, body));
  }

  @ApiOperation({ summary: 'Interno: cambio de plan pedido desde Kiri con la sesión de Kiri (sin contraseña)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/upgrade-plan')
  async upgradePlanInternal(@Body() body: { email: string; packageId: string; billingCycle?: 'monthly' | 'annual'; firstInvoiceDiscountPct?: number } & ConsentInput, @Req() req: ExpressRequest) {
    // Kiri ya autenticó a la persona (su sesión): la firma es la aceptación de
    // Términos + datos, con la IP y el navegador del usuario (consentMeta).
    const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
    return this.selfRegistrationService.upgradePlanInternal(body.email, body.packageId, body, this.consentMeta(req, body), billingCycle, Number(body.firstInvoiceDiscountPct) || 0);
  }

  @ApiOperation({ summary: 'Interno: contrato de uso de Shotra, Magenta o Kotiza de un usuario (lo crea si no existe), para ligarle sus facturas' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/usage-contract')
  async usageContract(@Body() body: { userId: string; application: string }) {
    const app = Object.keys(BASE_APPS).find((a) => a.toLowerCase() === String(body?.application || '').toLowerCase()) as BaseApp | undefined;
    if (!app || !body?.userId) throw new BadRequestException('userId y application (Shotra, Magenta o Kotiza) son obligatorios');
    return this.selfRegistrationService.usageContractFor(app, body.userId);
  }

  @ApiOperation({ summary: 'Interno: avatar vigente de un usuario por id o email (Shotra, Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/avatar')
  async getAvatar(@Body() body: { userId?: string; email?: string }) {
    return { url: await this.usersService.getAvatarUrl({ id: body?.userId, email: body?.email }) };
  }

  @ApiOperation({ summary: 'Interno: fijar el avatar de un usuario desde una imagen base64 (Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/set-avatar')
  async setAvatar(@Body() body: { email: string; dataUrl: string }) {
    return this.usersService.setAvatarFromDataUrl(body?.email, body?.dataUrl);
  }

  @ApiOperation({ summary: 'Interno: nombre en partes de un usuario por email (Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/person-name')
  async getPersonName(@Body() body: { email: string }) {
    return { name: await this.usersService.getPersonName(body?.email) };
  }

  @ApiOperation({ summary: 'Interno: fijar el nombre en partes de un usuario (Kiri)' })
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('internal/set-person-name')
  async setPersonName(@Body() body: { email: string; firstName: string; secondName?: string | null; firstSurname: string; secondSurname?: string | null }) {
    return this.usersService.setPersonName(body?.email, body);
  }

  @ApiOperation({ summary: 'Self-register a new account (principal + dependent)' })
  @Public()
  @Post('self-register')
  async selfRegister(@Body() dto: SelfRegisterDto, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.register(dto, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Verify registration email with code' })
  @Public()
  @Post('verify-registration')
  async verifyRegistration(@Body() dto: VerifyRegistrationDto) {
    return this.selfRegistrationService.verifyRegistration(dto);
  }

  @ApiOperation({ summary: 'Verify registration via email link (GET)' })
  @Public()
  @Get('verify-registration')
  @Header('Content-Type', 'text/html')
  async verifyRegistrationViaLink(@Query('email') email: string, @Query('code') code: string, @Res() res: Response) {
    let result: any;
    try {
      result = await this.selfRegistrationService.verifyRegistration({ email, code });
    } catch (err) {
      result = { success: false, message: err.message || 'Error de verificación', contractActivated: false };
    }
    
    const isSuccess = result.success && result.contractActivated;
    const isPending = result.success && !result.contractActivated;
    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'} - ${result.appName || 'InOut'}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; background: linear-gradient(135deg, #f5f7fa 0%, #e4e8ec 100%); min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; }
    .card { background: white; border-radius: 16px; padding: 2.5rem; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 20px 60px rgba(0,0,0,0.1); }
    .icon { font-size: 4rem; margin-bottom: 1rem; }
    h1 { color: #333; font-size: 1.5rem; margin-bottom: 0.5rem; }
    p { color: #666; font-size: 0.95rem; margin-bottom: 1rem; line-height: 1.5; }
    .info-box { background: #f8f8f8; border-radius: 8px; padding: 1rem; margin: 1.5rem 0; text-align: left; }
    .info-box p { margin: 0.3rem 0; font-size: 0.85rem; }
    .info-box strong { color: #333; }
    .info-box code { background: #eee; padding: 2px 6px; border-radius: 3px; font-size: 0.9rem; }
    .btn { display: inline-block; padding: 0.75rem 2rem; background: #ff7000; color: white; text-decoration: none; border-radius: 30px; font-weight: 600; font-size: 0.95rem; margin-top: 1rem; transition: background 0.2s; }
    .btn:hover { background: #e65c00; }
    .pending-msg { background: #fff3cd; border: 1px solid #ffc107; border-radius: 8px; padding: 1rem; margin: 1rem 0; }
    .pending-msg p { color: #856404; margin: 0; font-size: 0.88rem; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${isSuccess ? '✅' : isPending ? '📧' : '⚠️'}</div>
    <h1>${isSuccess ? '¡Cuenta activada!' : isPending ? '¡Email verificado!' : (result.message || 'Error')}</h1>
    ${isSuccess ? `
    <p>Tu contrato ha sido activado exitosamente. Ya puedes iniciar sesión en ${result.appName || 'InOut'}.</p>
    <div class="info-box">
      <p><strong>Plan:</strong> ${result.data?.packageName || ''}</p>
      <p><strong>Contrato:</strong> ${result.data?.contractCode || ''}</p>
      ${result.data?.endDate ? `<p><strong>Válido hasta:</strong> ${new Date(result.data.endDate).toLocaleDateString('es-CO')}</p>` : ''}
      <p><strong>Contraseña temporal:</strong> <code>1234567890</code></p>
    </div>
    <a href="${result.loginUrl || 'https://app.cyclonet.com.co/login'}" class="btn">Ir a ${result.appName || 'InOut'} →</a>
    ` : isPending ? `
    <p>${result.message}</p>
    <div class="info-box">
      <p><strong>Plan:</strong> ${result.data?.packageName || ''}</p>
      <p><strong>Contrato:</strong> ${result.data?.contractCode || ''}</p>
    </div>
    ${result.loginUrl ? `<a href="${result.loginUrl}" class="btn">Ir a ${result.appName || 'InOut'} →</a>` : ''}
    ` : `
    <p>Verifica que el enlace sea correcto o solicita uno nuevo.</p>
    `}
  </div>
</body>
</html>`;

    res.send(html);
  }

  @ApiOperation({ summary: 'Resend verification code' })
  @Public()
  @Post('resend-verification')
  async resendVerification(@Body() body: { email: string }) {
    return this.selfRegistrationService.resendVerificationCode(body.email);
  }

  @ApiOperation({ summary: 'Send contact form from landing' })
  @Public()
  @UseGuards(ContactRateLimitGuard)
  @Post('contact')
  async contactForm(@Body() body: { name: string; email: string; phone?: string; subject?: string; message: string; nit?: string; company?: string }) {
    return this.selfRegistrationService.sendContactEmail(body);
  }

  @ApiOperation({ summary: 'Upgrade plan for existing user' })
  @Public()
  @Post('upgrade-plan')
  async upgradePlan(@Body() body: { email: string; password: string; packageId: string; billingCycle?: 'monthly' | 'annual'; firstInvoiceDiscountPct?: number; partnerCode?: string } & ConsentInput, @Req() req: ExpressRequest) {
    // El descuento de la primera factura (Kiri: invitado por un amigo) solo se
    // acepta si lo manda el backend de Kiri con la clave interna: la ruta es
    // pública y, sin esto, cualquiera podría pedirse el descuento.
    const descuento = isInternalRequest(req) ? Number(body.firstInvoiceDiscountPct) || 0 : 0;
    const partnerCode = typeof body.partnerCode === 'string' ? body.partnerCode : undefined;
    return this.selfRegistrationService.upgradePlan(body.email, body.password, body.packageId, body, this.consentMeta(req, body), body.billingCycle, descuento, partnerCode);
  }

  @ApiOperation({ summary: 'Upgrade plan from inside an app with the current session' })
  @UseGuards(JwtAuthGuard)
  @Post('plan/upgrade')
  async upgradePlanFromApp(
    @Request() req,
    @Body() body: { packageId: string; billingCycle?: 'monthly' | 'annual' } & ConsentInput,
  ) {
    // Usuario y rol salen del JWT vigente, no del body.
    const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
    return this.selfRegistrationService.upgradePlanFromApp(req.user, body.packageId, body, requestMetaFrom(req), billingCycle);
  }

  @ApiOperation({ summary: 'Pending plan change (contract awaiting signatures) of the current account' })
  @UseGuards(JwtAuthGuard)
  @Get('plan/pending-upgrade')
  async pendingUpgrade(@Request() req, @Query('application') application?: string) {
    return this.selfRegistrationService.pendingUpgradeStatus(req.user.id, application);
  }

  @ApiOperation({ summary: 'Ensure a Kiri user exists in Authoriza (creates if not found)' })
  @Public()
  // Solo el backend de Kiri (x-internal-key): crea cuentas ya activas
  @UseGuards(InternalOrAdminGuard)
  @Post('ensure-kiri-user')
  async ensureKiriUser(@Body() body: { email: string; password: string; nombre?: string }) {
    return this.selfRegistrationService.ensureKiriUser(body.email, body.password, body.nombre);
  }

  @ApiOperation({ summary: 'Register a Kiri user with email verification' })
  @Public()
  @Post('register-kiri')
  async registerKiri(@Body() body: {
    email: string; password: string; firstName: string; secondName?: string;
    firstSurname: string; secondSurname?: string; documentType?: string; documentNumber?: string;
    phone?: string; birthdate?: string; gender?: string; civilStatus?: string;
  } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.registerKiriUser(body, this.consentMeta(req, body));
  }

  @ApiOperation({ summary: 'Register a Shotra user with email verification' })
  @Public()
  @Post('register-shotra')
  async registerShotra(@Body() body: {
    email: string; password: string; firstName: string; secondName?: string;
    firstSurname: string; secondSurname?: string; documentType?: string; documentNumber?: string; phone: string;
    birthdate?: string; gender?: string; civilStatus?: string;
  } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.registerShotraUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Activar Shotra en una cuenta CycloNet existente (valida la contraseña; exige términos + habeas data)' })
  @Public()
  @UseGuards(PasswordAttemptsRateLimitGuard)
  @Post('activate-shotra')
  async activateShotra(@Body() body: { email: string; password: string } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.activateShotraForExistingUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Verify Shotra user email (POST, para clientes móviles)' })
  @Public()
  @Post('verify-shotra')
  async verifyShotra(@Body() body: { email: string; code: string }) {
    return this.selfRegistrationService.verifyShotraUser(body.email, body.code);
  }

  @ApiOperation({ summary: 'Registrar un técnico de Magenta con verificación por correo (acceso base, sin paquete)' })
  @Public()
  @Post('register-magenta')
  async registerMagenta(@Body() body: {
    email: string; password: string; firstName: string; secondName?: string;
    firstSurname: string; secondSurname?: string; documentType?: string; documentNumber?: string; phone: string;
    birthdate?: string; gender?: string; civilStatus?: string;
  } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.registerMagentaUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Activar Magenta en una cuenta CycloNet existente (valida la contraseña; exige términos + habeas data)' })
  @Public()
  @UseGuards(PasswordAttemptsRateLimitGuard)
  @Post('activate-magenta')
  async activateMagenta(@Body() body: { email: string; password: string } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.activateMagentaForExistingUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Verificar el correo de un técnico de Magenta (POST)' })
  @Public()
  @Post('verify-magenta')
  async verifyMagenta(@Body() body: { email: string; code: string }) {
    return this.selfRegistrationService.verifyMagentaUser(body.email, body.code);
  }

  @ApiOperation({ summary: 'Registrar un negocio en Kotiza con verificación por correo (acceso base, contrato de uso)' })
  @Public()
  @Post('register-kotiza')
  async registerKotiza(@Body() body: {
    email: string; password: string; firstName: string; secondName?: string;
    firstSurname: string; secondSurname?: string; documentType?: string; documentNumber?: string; phone: string;
    birthdate?: string; gender?: string; civilStatus?: string;
  } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.registerKotizaUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Activar Kotiza en una cuenta CycloNet existente (valida la contraseña; exige términos + habeas data)' })
  @Public()
  @UseGuards(PasswordAttemptsRateLimitGuard)
  @Post('activate-kotiza')
  async activateKotiza(@Body() body: { email: string; password: string } & ConsentInput, @Req() req: ExpressRequest) {
    return this.selfRegistrationService.activateKotizaForExistingUser(body, this.requestMeta(req));
  }

  @ApiOperation({ summary: 'Verificar el correo de un negocio de Kotiza (POST)' })
  @Public()
  @Post('verify-kotiza')
  async verifyKotiza(@Body() body: { email: string; code: string }) {
    return this.selfRegistrationService.verifyKotizaUser(body.email, body.code);
  }

  @ApiOperation({ summary: 'Verify Kiri user email via link (GET)' })
  @Public()
  @Get('verify-kiri')
  @Header('Content-Type', 'text/html')
  async verifyKiriViaLink(@Query('email') email: string, @Query('code') code: string, @Res() res: Response) {
    let result: any;
    try {
      result = await this.selfRegistrationService.verifyKiriUser(email, code);
    } catch (err) {
      result = { success: false, message: err.message || 'Error de verificación' };
    }
    const isSuccess = result.success;
    const kiriUrl = process.env.KIRI_LOGIN_URL || 'https://kiri.cyclonet.com.co/login';
    const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'} - Kiri Finance</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Segoe UI',Arial,sans-serif;background:linear-gradient(135deg,#f0f4f0,#d8e3d8);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
  .card{background:#fff;border-radius:20px;padding:3rem 2.5rem;max-width:440px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(27,67,50,0.15)}
  .icon{width:80px;height:80px;background:${isSuccess ? '#d8f3dc' : '#fff3cd'};border-radius:24px;line-height:80px;font-size:40px;margin:0 auto 1.5rem}
  h1{color:#1b4332;font-size:1.5rem;margin-bottom:0.75rem;font-weight:800}
  p{color:#6b7280;font-size:0.95rem;margin-bottom:1.5rem;line-height:1.6}
  .btn{display:inline-block;padding:0.85rem 2.5rem;background:linear-gradient(135deg,#2d6a4f,#40916c);color:#fff;text-decoration:none;border-radius:50px;font-weight:700;font-size:0.95rem}
</style></head>
<body>
  <div class="card">
    <div class="icon">${isSuccess ? '🌱' : '⚠️'}</div>
    <h1>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'}</h1>
    <p>${isSuccess ? 'Tu cuenta de Kiri Finance ha sido activada. Ya puedes iniciar sesión y empezar a organizar tus finanzas.' : (result.message || 'No se pudo verificar tu cuenta.')}</p>
    ${isSuccess ? `<a href="${kiriUrl}" class="btn">Ir a Kiri Finance →</a>` : ''}
  </div>
</body></html>`;
    res.send(html);
  }

  @ApiOperation({ summary: 'Verify Shotra user email via link (GET)' })
  @Public()
  @Get('verify-shotra')
  @Header('Content-Type', 'text/html')
  async verifyShotraViaLink(@Query('email') email: string, @Query('code') code: string, @Res() res: Response) {
    let result: any;
    try {
      result = await this.selfRegistrationService.verifyShotraUser(email, code);
    } catch (err) {
      result = { success: false, message: err.message || 'Error de verificación' };
    }
    const isSuccess = result.success;
    const shotraUrl = process.env.SHOTRA_LOGIN_URL || 'https://shotra.cyclonet.com.co/login';
    const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'} - SHOTRA</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Segoe UI',Arial,sans-serif;background:#0e0f11;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
  .card{background:#161616;border-radius:20px;padding:3rem 2.5rem;max-width:440px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.5);border:1px solid #262626}
  .icon{width:80px;height:80px;background:${isSuccess ? 'rgba(78,205,196,0.15)' : 'rgba(243,156,18,0.15)'};border-radius:24px;line-height:80px;font-size:40px;margin:0 auto 1.5rem}
  h1{color:#fff;font-size:1.5rem;margin-bottom:0.75rem;font-weight:800}
  p{color:#aaa;font-size:0.95rem;margin-bottom:1.5rem;line-height:1.6}
  .btn{display:inline-block;padding:0.85rem 2.5rem;background:#4ecdc4;color:#04211f;text-decoration:none;border-radius:50px;font-weight:800;font-size:0.95rem}
</style></head>
<body>
  <div class="card">
    <div class="icon">${isSuccess ? '✅' : '⚠️'}</div>
    <h1>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'}</h1>
    <p>${isSuccess ? 'Tu cuenta de SHOTRA ha sido activada. Ya puedes iniciar sesión en la app y empezar a conectar soluciones.' : (result.message || 'No se pudo verificar tu cuenta.')}</p>
    ${isSuccess ? `<a href="${shotraUrl}" class="btn">Ir a SHOTRA →</a>` : ''}
  </div>
</body></html>`;
    res.send(html);
  }

  @ApiOperation({ summary: 'Verificar el correo de un técnico de Magenta desde el enlace (GET)' })
  @Public()
  @Get('verify-magenta')
  @Header('Content-Type', 'text/html')
  async verifyMagentaViaLink(@Query('email') email: string, @Query('code') code: string, @Res() res: Response) {
    let result: any;
    try {
      result = await this.selfRegistrationService.verifyMagentaUser(email, code);
    } catch (err) {
      result = { success: false, message: err.message || 'Error de verificación' };
    }
    const isSuccess = result.success;
    const magentaUrl = process.env.MAGENTA_LOGIN_URL || 'https://magenta.cyclonet.com.co/login';
    const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
    // Marca Magenta: azul #2E90DB solo decorativo; botones en #1D74AE (texto blanco). Trato de usted.
    const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'} - Magenta</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Nunito Sans','Segoe UI',Arial,sans-serif;background:#F4F8FC;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
  .card{background:#fff;border-radius:20px;padding:3rem 2.5rem;max-width:440px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(29,116,174,0.15);border-top:6px solid #2E90DB}
  .icon{width:80px;height:80px;background:${isSuccess ? '#E3F1FB' : '#FFF3CD'};border-radius:24px;line-height:80px;font-size:40px;margin:0 auto 1.5rem}
  h1{color:#1F2A37;font-size:1.5rem;margin-bottom:0.75rem;font-weight:800}
  p{color:#4B5563;font-size:1rem;margin-bottom:1.5rem;line-height:1.6}
  .btn{display:inline-block;min-height:44px;padding:0.85rem 2.5rem;background:#1D74AE;color:#fff;text-decoration:none;border-radius:50px;font-weight:700;font-size:1rem}
</style></head>
<body>
  <div class="card">
    <div class="icon">${isSuccess ? '✅' : '⚠️'}</div>
    <h1>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'}</h1>
    <p>${isSuccess ? 'Su cuenta de Magenta quedó activa. Ya puede iniciar sesión y organizar sus trabajos.' : esc(result.message || 'No se pudo verificar su cuenta.')}</p>
    ${isSuccess ? `<a href="${magentaUrl}" class="btn">Ir a Magenta →</a>` : ''}
  </div>
</body></html>`;
    res.send(html);
  }

  @ApiOperation({ summary: 'Verificar el correo de un negocio de Kotiza desde el enlace (GET)' })
  @Public()
  @Get('verify-kotiza')
  @Header('Content-Type', 'text/html')
  async verifyKotizaViaLink(@Query('email') email: string, @Query('code') code: string, @Res() res: Response) {
    let result: any;
    try {
      result = await this.selfRegistrationService.verifyKotizaUser(email, code);
    } catch (err) {
      result = { success: false, message: err.message || 'Error de verificación' };
    }
    const isSuccess = result.success;
    const kotizaUrl = process.env.KOTIZA_LOGIN_URL || 'https://kotiza.cyclonet.com.co/ingresar';
    const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
    // Marca Kotiza: tinta #132D46, cian #08B4D6, chispa #FE5F38. Trato de tú.
    const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'} - Kotiza</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Plus Jakarta Sans','Segoe UI',Arial,sans-serif;background:#F4F7FB;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
  .card{background:#fff;border-radius:28px;padding:3rem 2.5rem;max-width:440px;width:100%;text-align:center;box-shadow:0 24px 48px -20px rgba(19,45,70,.28)}
  .marca{font-size:1.9rem;font-weight:800;color:#132D46;letter-spacing:-.03em;margin-bottom:1.75rem}
  .marca b{color:#08B4D6}
  .icon{width:72px;height:72px;background:${isSuccess ? '#E6F8FC' : '#FFF0EB'};color:${isSuccess ? '#06758C' : '#E44A24'};border-radius:22px;line-height:72px;font-size:34px;font-weight:800;margin:0 auto 1.5rem}
  h1{color:#132D46;font-size:1.5rem;margin-bottom:0.75rem;font-weight:800}
  p{color:#5B6B80;font-size:1rem;margin-bottom:1.75rem;line-height:1.6}
  .btn{display:inline-block;min-height:48px;padding:0.95rem 2.5rem;background:#132D46;color:#fff;text-decoration:none;border-radius:16px;font-weight:700;font-size:1rem}
</style></head>
<body>
  <div class="card">
    <div class="marca"><b>K</b>otiza</div>
    <div class="icon">${isSuccess ? '&#10003;' : '!'}</div>
    <h1>${isSuccess ? '¡Cuenta verificada!' : 'Verificación'}</h1>
    <p>${isSuccess ? 'Tu cuenta de Kotiza quedó activa. Ya puedes entrar y armar tu cotizador.' : esc(result.message || 'No se pudo verificar tu cuenta.')}</p>
    ${isSuccess ? `<a href="${kotizaUrl}" class="btn">Entrar a Kotiza</a>` : ''}
  </div>
</body></html>`;
    res.send(html);
  }
}
