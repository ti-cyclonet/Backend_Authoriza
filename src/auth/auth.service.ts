import * as bcrypt from 'bcrypt';
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { jwtConstants } from './constants';
import { LoginDto } from './dto/login.dto';
import { ApplicationsService } from 'src/applications/applications.service';
import { UsersService } from 'src/users/users.service';
import { LogsService } from '../logs/logs.service';
import { LogAction } from '../logs/entities/log.entity';
export interface AuthenticatedUser {
  id: string;
  email: string;
  image: string;
  name: string;
  rol: string;
  rolDescription: string;
  firstName?: string;
  secondName?: string;
  businessName?: string;
  isAuthorizedSigner?: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly applicationsService: ApplicationsService,
    private readonly usersService: UsersService,
    private readonly logsService: LogsService,
  ) {}

  /**
   * URL de la foto de perfil a servir en el `user.image` que reciben TODAS las
   * apps: el avatar centralizado (BasicData.avatarUrl) si existe; si no, el
   * avatar generado por iniciales como fallback.
   */
  private avatarFor(user: any): string {
    return (
      user?.basicData?.avatarUrl ||
      'https://ui-avatars.com/api/?name=' + encodeURIComponent(user?.strUserName || 'U')
    );
  }

  async validateUser(
    loginDto: LoginDto,
  ): Promise<{
    access_token: string;
    user: AuthenticatedUser & {
      mustChangePassword?: boolean;
      passwordExpired?: boolean;
    };
    contract?: {
      codePrefix: string;
      clientName?: string | null;
      packageName?: string | null;
    };
    contracts?: Array<{
      contractId: string;
      clientName: string;
      packageName: string;
    }>;
    /** Solo con contracts[]: requerido por POST /auth/login/complete. */
    selectionToken?: string;
  }> {
    const { email, password, applicationName } = loginDto;

    // 1. Obtener los roles válidos para esta aplicación
    const validRoles =
      await this.applicationsService.findRolesByApplicationName(
        applicationName,
      );

    // 2. Buscar el usuario por email
    const user = await this.usersService.findEntityByEmail(email);
    if (!user) {
      throw new UnauthorizedException('Incorrect credentials');
    }

    // 3. Validar la contraseña
    const isPasswordValid = await bcrypt.compare(password, user.strPassword);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Incorrect credentials');
    }

    // 4. validar si el usuario está activo o por vencer
    const allowedStatuses = ['ACTIVE', 'EXPIRING', 'CONFIRMED'];
    if (!allowedStatuses.includes(user.strStatus?.toUpperCase())) {
      throw new UnauthorizedException(
        'Inactive or expired user. Access denied.',
      );
    }

    // 5. Validar si su rol está dentro de los roles válidos
    // Roles que no habilitan inicio de sesión en aplicaciones (solo administrativos)
    const blockedRoles = ['accountOwner'];

    // Buscar roles activos del usuario para la aplicación solicitada,
    // EXCLUYENDO los roles bloqueados. Así, si el usuario tiene accountOwner
    // PERO también un rol válido (ej. userShotra), no se le bloquea el login:
    // simplemente se ignora el rol administrativo.
    const userActiveRoles = user.userRoles?.filter(ur =>
      ur.status === 'ACTIVE' &&
      validRoles.includes(ur.role?.strName) &&
      !blockedRoles.includes(ur.role?.strName)
    ) || [];

    if (userActiveRoles.length === 0) {
      // ¿Tenía solo roles bloqueados (accountOwner) para esta app? Mensaje claro.
      const hadOnlyBlocked = (user.userRoles || []).some(ur =>
        ur.status === 'ACTIVE' &&
        validRoles.includes(ur.role?.strName) &&
        blockedRoles.includes(ur.role?.strName)
      );
      if (hadOnlyBlocked) {
        throw new UnauthorizedException('This account type cannot log in to applications');
      }
      throw new UnauthorizedException('UNAUTHORIZED');
    }

    // Un rol de cliente del MarketPlace (clienteInout) no es una empresa en la
    // que trabaje: esos clientes entran por la tienda (marketplace-client.service).
    // Si además tiene un rol de staff, el panel solo considera los de staff; así
    // ser cliente de otro negocio no le obliga a elegir empresa al entrar.
    const staffRoles = userActiveRoles.filter(ur => !AuthService.CUSTOMER_ROLES.includes(ur.role?.strName || ''));
    if (staffRoles.length === 0) throw AuthService.customerOnly(userActiveRoles);
    const panelRoles = AuthService.preferFactonetCompany(staffRoles);

    // Detectar múltiples contratos (para esta app) y forzar selección cuando hay
    // ambigüedad. Cada contrato representa un "tenant"/plan distinto; el usuario
    // debe elegir con cuál sesión entrar para que tenantId/rol sean deterministas.
    const uniqueContracts = new Map();
    panelRoles.forEach(ur => {
      if (ur.contractId && ur.contract) {
        uniqueContracts.set(ur.contractId, {
          contractId: ur.contractId,
          clientName: ur.contract.user?.basicData?.strPersonType === 'N' 
            ? `${ur.contract.user.basicData.naturalPersonData?.firstName || ''} ${ur.contract.user.basicData.naturalPersonData?.firstSurname || ''}`.trim()
            : ur.contract.user?.basicData?.legalEntityData?.businessName || 'Cliente',
          packageName: ur.contract.package?.name || 'Paquete',
          // Aplicación destino del contrato (para distinguir tenants del mismo titular)
          targetApplication: ur.contract.package?.targetApplication || applicationName,
        });
      }
    });

    // Si hay múltiples contratos, retornarlos para que el usuario elija (selector)
    if (uniqueContracts.size > 1) {
      const contracts = Array.from(uniqueContracts.values());
      return {
        access_token: '',
        // Prueba de que la contraseña ya se validó: login/complete la exige
        selectionToken: this.signContractSelectionToken(user.id, user.strUserName, applicationName),
        user: {
          id: user.id,
          email: user.strUserName,
          image: '',
          name: user.strUserName,
          rol: '',
          rolDescription: ''
        },
        contracts
      };
    }

    // Elegir el rol activo de forma DETERMINISTA:
    // preferir el rol ligado a un contrato (si existe) sobre roles sin contrato,
    // para que tenantId/codePrefix se deriven de un contrato real y no de [0] arbitrario.
    const roleWithContract = AuthService.preferStaffRole(panelRoles.filter(ur => ur.contractId && ur.contract));
    const selectedUserRole = roleWithContract || AuthService.preferStaffRole(panelRoles);
    const activeRole = selectedUserRole.role;

    // 6. Validar si debe cambiar su contraseña
    const mustChangePassword = !!user.mustChangePassword;

    // 7. Validar si han pasado más de 90 días desde el último cambio
    const now = new Date();
    const expirationDate = new Date(user.lastPasswordChange || now);
    expirationDate.setDate(expirationDate.getDate() + 90);
    const passwordExpired = now > expirationDate;

    // 8. Generar token JWT con tenantId basado en el contrato del rol seleccionado
    // El tenantId es el dueño del contrato al que está vinculado el rol activo del usuario
    const contractOwner = selectedUserRole.contract?.user;
    let tenantId = contractOwner?.id || user.id;

    // Si el usuario no tiene contrato directo, buscar a través de dependencias
    if (!contractOwner && !AuthService.isOwnAccountRole(selectedUserRole)) {
      const dependency = user.principals?.find(p => p.status === 'ACTIVE');
      if (dependency) {
        tenantId = dependency.principalUserId;
      }
    }
    let codePrefix = selectedUserRole.contract?.codePrefix || null;
    const selectedContractId = selectedUserRole.contractId || null;

    const payload = {
      sub: user.id,
      email: user.strUserName,
      tenantId: tenantId,
      // Incluir contractId también en el login de un solo contrato, para que las
      // apps que scopean por contrato tengan el dato disponible.
      contractId: selectedContractId,
      rol: activeRole.strName,
      image: this.avatarFor(user)
    };
    const token = this.jwtService.sign(payload);
    
    // Log login exitoso
    await this.logsService.info(
      LogAction.LOGIN,
      `User logged in: ${user.strUserName}`,
      user.id,
      null,
      { 
        application: applicationName,
        role: activeRole.strName,
        userStatus: user.strStatus,
        mustChangePassword,
        passwordExpired
      }
    );

    // 9. Construir usuario sin datos sensibles
    const userWithoutSensitiveData: AuthenticatedUser & {
      firstName?: string;
      secondName?: string;
      businessName?: string;
      mustChangePassword?: boolean;
      passwordExpired?: boolean;
      isAuthorizedSigner?: boolean;
    } = {
      id: user.id,
      email: user.strUserName,
      image: this.avatarFor(user),
      name: user.strUserName,
      rol: activeRole.strName,
      rolDescription: activeRole.strDescription1 || '',
      isAuthorizedSigner: await this.usersService.isUserAuthorizedSigner(user.id),
      mustChangePassword,
      passwordExpired,
    };

    // Si es persona natural
    if (user.basicData?.strPersonType === 'N') {
      userWithoutSensitiveData.firstName =
        user.basicData?.naturalPersonData?.firstName || '';
      userWithoutSensitiveData.secondName =
        user.basicData?.naturalPersonData?.secondName || '';
    }

    // Si es persona jurídica
    if (user.basicData?.strPersonType === 'J') {
      userWithoutSensitiveData.businessName =
        user.basicData?.legalEntityData?.businessName || '';
    }

    return {
      access_token: token,
      user: userWithoutSensitiveData,
      contract: {
        codePrefix: codePrefix,
        clientName: uniqueContracts.size === 1 
          ? Array.from(uniqueContracts.values())[0].clientName 
          : null,
        packageName: uniqueContracts.size === 1 
          ? Array.from(uniqueContracts.values())[0].packageName 
          : null,
      }
    };
  }

  async checkEmailExists(email: string): Promise<{ id: string } | null> {
    const user = await this.usersService.findEntityByEmail(email);
    return user ? { id: user.id } : null;
  }

  /**
   * Returns the access status of a user by email, used by external apps (Kiri)
   * to determine if the user is allowed to access. Authoriza is the source of truth.
   * A user is allowed only if verified and status is ACTIVE.
   */
  async getUserAccessStatus(email: string): Promise<{
    exists: boolean;
    allowed: boolean;
    status: string | null;
    isVerified: boolean;
    reason?: string;
  }> {
    const user = await this.usersService.findEntityByEmail(email);
    if (!user) {
      return { exists: false, allowed: false, status: null, isVerified: false, reason: 'USER_NOT_FOUND' };
    }

    const status = user.strStatus;
    const isVerified = !!user.isVerified;
    const blockedStatuses = ['INACTIVE', 'SUSPENDED', 'DELINQUENT', 'DELETED'];

    let allowed = true;
    let reason: string | undefined;

    if (!isVerified) {
      allowed = false;
      reason = 'NOT_VERIFIED';
    } else if (blockedStatuses.includes(status)) {
      allowed = false;
      reason = status;
    } else if (status === 'UNCONFIRMED') {
      allowed = false;
      reason = 'UNCONFIRMED';
    }

    return { exists: true, allowed, status, isVerified, reason };
  }

  /**
   * Valida email + contraseña contra Authoriza en nombre de otra app del
   * ecosistema (Kiri), que ya no guarda contraseñas propias. Devuelve también el
   * estado de acceso para resolver el login en una sola llamada.
   */
  async verifyCredentials(email: string, password: string): Promise<{
    exists: boolean;
    valid: boolean;
    allowed: boolean;
    status: string | null;
    reason?: string;
    mustChangePassword: boolean;
    avatarUrl?: string | null;
  }> {
    const normalized = (email || '').trim();
    const user = normalized ? await this.usersService.findEntityByEmail(normalized) : null;
    if (!user || user.deletedAt) {
      return { exists: false, valid: false, allowed: false, status: null, reason: 'USER_NOT_FOUND', mustChangePassword: false };
    }

    const valid = !!password && !!user.strPassword && (await bcrypt.compare(password, user.strPassword));
    if (!valid) {
      // Sin detalles de estado: no filtrar información a quien no probó la contraseña
      return { exists: true, valid: false, allowed: false, status: null, reason: 'INVALID_PASSWORD', mustChangePassword: false };
    }

    const access = await this.getUserAccessStatus(normalized);
    return {
      exists: true,
      valid: true,
      allowed: access.allowed,
      status: access.status,
      reason: access.reason,
      mustChangePassword: !!user.mustChangePassword,
      avatarUrl: user.basicData?.avatarUrl || null,
    };
  }

  /**
   * Emite un token para OTRA aplicación a partir de una sesión ya autenticada,
   * SIN pedir contraseña. Pensado para el "cambio de app" dentro del ecosistema:
   * un usuario logueado en InOut puede obtener un token de Shotra para publicar
   * solicitudes (bonus CycloNet: rol userShotra otorgado al firmar contrato InOut).
   *
   * Seguridad: el userId proviene del JWT vigente (no del body). Solo se emite el
   * token si el usuario TIENE un rol ACTIVE válido para la app destino. No requiere
   * contrato en la app destino (el rol userShotra del bonus va con contractId=null).
   */
  /**
   * Renueva el token de la sesión vigente (mismo rol, tenant y contrato) para
   * pantallas que quedan abiertas, como el Dashboard. Se revalida contra la base
   * de datos en cada renovación: si el usuario fue desactivado o perdió el rol,
   * no se renueva. La sesión tiene una duración máxima desde el login original
   * (claim `ses`), así que un token no se puede renovar indefinidamente.
   */
  static readonly MAX_SESSION_SECONDS = 12 * 60 * 60;

  /**
   * Renovación a partir del token tal como llega, aunque ya haya vencido: la
   * firma debe ser válida (lo emitió Authoriza) y la sesión no puede superar
   * MAX_SESSION_SECONDS desde el login original, así que un token robado no
   * sirve para renovar más allá de ese límite.
   */
  async renewSessionFromToken(token: string): Promise<{ access_token: string; sessionEndsAt: string }> {
    if (!token) throw new UnauthorizedException('Se requiere autenticación.');
    let payload: any;
    try {
      payload = this.jwtService.verify(token, { ignoreExpiration: true });
    } catch {
      throw new UnauthorizedException('Sesión inválida.');
    }
    if (!payload?.sub) throw new UnauthorizedException('Sesión inválida.');
    return this.renewSession({
      id: payload.sub,
      email: payload.email,
      tenantId: payload.tenantId,
      rol: payload.rol,
      contractId: payload.contractId,
      iat: payload.iat,
      ses: payload.ses,
    });
  }

  async renewSession(session: {
    id: string;
    email: string;
    tenantId?: string;
    rol?: string;
    contractId?: string | null;
    iat?: number;
    ses?: number;
  }): Promise<{ access_token: string; sessionEndsAt: string }> {
    const started = Number(session.ses || session.iat) || Math.floor(Date.now() / 1000);
    const endsAt = started + AuthService.MAX_SESSION_SECONDS;
    if (Math.floor(Date.now() / 1000) >= endsAt) {
      throw new UnauthorizedException('La sesión alcanzó su duración máxima. Inicia sesión de nuevo.');
    }

    const user = await this.usersService.findEntityById(session.id);
    if (!user || (user as any).deletedAt) throw new UnauthorizedException('User not found');
    const allowedStatuses = ['ACTIVE', 'EXPIRING', 'CONFIRMED'];
    if (!allowedStatuses.includes(user.strStatus?.toUpperCase())) {
      throw new UnauthorizedException('Inactive or expired user. Access denied.');
    }
    const stillHasRole = (user.userRoles || []).some(
      (ur) =>
        ur.status === 'ACTIVE' &&
        ur.role?.strName === session.rol &&
        (!session.contractId || ur.contractId === session.contractId),
    );
    if (!stillHasRole) {
      throw new UnauthorizedException('El rol de esta sesión ya no está activo. Inicia sesión de nuevo.');
    }

    const access_token = this.jwtService.sign({
      sub: user.id,
      email: user.strUserName,
      tenantId: session.tenantId,
      contractId: session.contractId || null,
      rol: session.rol,
      image: this.avatarFor(user),
      ses: started,
    });
    return { access_token, sessionEndsAt: new Date(endsAt * 1000).toISOString() };
  }

  async switchApplication(
    userId: string,
    applicationName: string,
  ): Promise<{ access_token: string; user: AuthenticatedUser }> {
    if (!applicationName) {
      throw new UnauthorizedException('applicationName es requerido');
    }

    const user = await this.usersService.findEntityById(userId);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Validar estado del usuario (igual que el login normal)
    const allowedStatuses = ['ACTIVE', 'EXPIRING', 'CONFIRMED'];
    if (!allowedStatuses.includes(user.strStatus?.toUpperCase())) {
      throw new UnauthorizedException('Inactive or expired user. Access denied.');
    }

    // Roles válidos para la app destino
    const validRoles =
      await this.applicationsService.findRolesByApplicationName(applicationName);

    // Roles administrativos que no habilitan inicio de sesión en apps
    const blockedRoles = ['accountOwner'];

    // Buscar un rol ACTIVE válido para la app destino (con o sin contrato).
    const userActiveRoles = (user.userRoles || []).filter(
      (ur) =>
        ur.status === 'ACTIVE' &&
        validRoles.includes(ur.role?.strName) &&
        !blockedRoles.includes(ur.role?.strName),
    );

    if (userActiveRoles.length === 0) {
      throw new UnauthorizedException(
        `El usuario no tiene acceso activo a ${applicationName}.`,
      );
    }

    if (userActiveRoles.every((ur) => AuthService.CUSTOMER_ROLES.includes(ur.role?.strName || ''))) {
      throw AuthService.customerOnly(userActiveRoles);
    }

    // Preferir un rol ligado a contrato (determinismo de tenant); si no hay,
    // usar el primero (ej. el bonus userShotra con contractId=null).
    const roleWithContract = AuthService.preferStaffRole(userActiveRoles.filter((ur) => ur.contractId && ur.contract));
    const selectedUserRole = roleWithContract || AuthService.preferStaffRole(userActiveRoles);
    const activeRole = selectedUserRole.role;

    // tenantId: dueño del contrato del rol si existe; si no, el propio usuario.
    const contractOwner = selectedUserRole.contract?.user;
    let tenantId = contractOwner?.id || user.id;
    if (!contractOwner && !AuthService.isOwnAccountRole(selectedUserRole)) {
      const dependency = user.principals?.find((p) => p.status === 'ACTIVE');
      if (dependency) {
        tenantId = dependency.principalUserId;
      }
    }

    const payload = {
      sub: user.id,
      email: user.strUserName,
      tenantId,
      contractId: selectedUserRole.contractId || null,
      rol: activeRole.strName,
      image: this.avatarFor(user),
    };
    const token = this.jwtService.sign(payload);

    await this.logsService.info(
      LogAction.LOGIN,
      `User switched application: ${user.strUserName} -> ${applicationName}`,
      user.id,
      null,
      { application: applicationName, role: activeRole.strName },
    );

    const userData: AuthenticatedUser = {
      id: user.id,
      email: user.strUserName,
      image: this.avatarFor(user),
      name: user.strUserName,
      rol: activeRole.strName,
      rolDescription: activeRole.strDescription1 || '',
    };

    return { access_token: token, user: userData };
  }

  /**
   * Token de un solo propósito para el selector de contrato (usuario con
   * varios contratos para la app). Se firma con una clave DERIVADA del
   * secreto de sesión, así que JwtStrategy lo rechaza: no sirve como token de
   * acceso en ningún endpoint protegido, solo en login/complete.
   */
  private static readonly SELECTION_PURPOSE = 'contract-selection';

  private selectionSecret(): string {
    return `${jwtConstants.secret}#${AuthService.SELECTION_PURPOSE}`;
  }

  private signContractSelectionToken(userId: string, email: string, applicationName: string): string {
    return this.jwtService.sign(
      { sub: userId, email, app: applicationName, purpose: AuthService.SELECTION_PURPOSE },
      { secret: this.selectionSecret(), expiresIn: '5m' },
    );
  }

  /**
   * POST /auth/login/complete: antes emitía un token de sesión solo con
   * email + contractId (sin contraseña). Ahora exige el selectionToken que
   * devuelve el login tras validar la contraseña, para el mismo correo y app.
   */
  async completeLoginWithSelection(body: {
    email: string;
    applicationName: string;
    contractId: string;
    selectionToken?: string;
  }) {
    if (!body?.selectionToken) {
      throw new UnauthorizedException('Inicia sesión de nuevo para elegir el cliente.');
    }
    let payload: any;
    try {
      payload = this.jwtService.verify(body.selectionToken, { secret: this.selectionSecret() });
    } catch {
      throw new UnauthorizedException('La selección de cliente expiró. Inicia sesión de nuevo.');
    }
    const sameEmail = (payload?.email || '').toLowerCase() === (body.email || '').toLowerCase();
    const sameApp = (payload?.app || '').toLowerCase() === (body.applicationName || '').toLowerCase();
    if (payload?.purpose !== AuthService.SELECTION_PURPOSE || !sameEmail || !sameApp) {
      throw new UnauthorizedException('Selección de cliente no válida. Inicia sesión de nuevo.');
    }
    return this.completeLoginWithContract(payload.email, body.applicationName, body.contractId);
  }

  /**
   * Roles que solo sirven para comprar en el MarketPlace del negocio. Un
   * usuario puede tenerlos A LA VEZ que un rol de staff en el mismo contrato
   * (p. ej. Administrador y Cliente): el login del panel debe entrar con el
   * de staff, y el del MarketPlace pide el de cliente explícitamente.
   */
  static readonly CUSTOMER_ROLES = ['clienteInout'];

  /**
   * Quien solo es cliente de una o varias tiendas no entra a la aplicación: 403
   * con las tiendas donde sí puede iniciar sesión (InOut le muestra el enlace).
   */
  static customerOnly(roles: any[]): ForbiddenException {
    const stores = new Map<string, { tenantId: string; name: string }>();
    for (const ur of roles) {
      const owner = ur.contract?.user;
      if (!owner?.id || stores.has(owner.id)) continue;
      const person = owner.basicData?.naturalPersonData;
      const name = owner.basicData?.legalEntityData?.businessName
        || [person?.firstName, person?.firstSurname].filter(Boolean).join(' ')
        || 'Tienda';
      stores.set(owner.id, { tenantId: owner.id, name });
    }
    return new ForbiddenException({
      code: 'CUSTOMER_ONLY',
      message: 'Tu cuenta es de cliente: inicia sesión en la tienda del negocio, no en la aplicación.',
      stores: [...stores.values()],
    });
  }

  /**
   * FactoNet: la empresa (empresaFactonet) ya ve y paga sus facturas con CycloNet,
   * así que el rol de cliente (adminInvoices, p. ej. por su contrato de InOut) del
   * mismo titular sobra. Sin esto, quien usa InOut y además contrató la
   * contabilidad tendría que elegir contrato al entrar a FactoNet.
   */
  static preferFactonetCompany<T extends { role?: { strName?: string }; contract?: { user?: { id?: string } } | null }>(roles: T[]): T[] {
    const owners = new Set(roles.filter((ur) => ur.role?.strName === 'empresaFactonet').map((ur) => ur.contract?.user?.id).filter(Boolean));
    if (!owners.size) return roles;
    return roles.filter((ur) => !(ur.role?.strName === 'adminInvoices' && owners.has(ur.contract?.user?.id)));
  }

  /**
   * adminInvoices sin contrato es el rol con el que alguien paga SUS facturas
   * con CycloNet (lo da el contrato de uso de Shotra/Magenta, ver
   * usage-contracts.ts): la cuenta es la suya, aunque además dependa de otros
   * negocios. Sin esto entraba con la cuenta del primer negocio del que es
   * cliente u operador y no veía su factura.
   */
  static isOwnAccountRole(ur?: { contractId?: string | null; role?: { strName?: string } } | null): boolean {
    return ur?.role?.strName === 'adminInvoices' && !ur.contractId;
  }

  /** De varios user_roles, el primero que NO sea de cliente (o el primero si todos lo son). */
  static preferStaffRole<T extends { role?: { strName?: string } }>(roles: T[]): T | undefined {
    return roles.find((ur) => !AuthService.CUSTOMER_ROLES.includes(ur.role?.strName || '')) || roles[0];
  }

  async completeLoginWithContract(
    email: string,
    applicationName: string,
    contractId: string,
    /** Rol a usar si el usuario tiene varios en el contrato (el MarketPlace pide 'clienteInout'). */
    preferredRole?: string,
  ): Promise<{
    access_token: string;
    user: AuthenticatedUser & {
      mustChangePassword?: boolean;
      passwordExpired?: boolean;
      isAuthorizedSigner?: boolean;
    };
    contract?: {
      codePrefix: string;
      clientName?: string | null;
      packageName?: string | null;
    };
  }> {
    // Buscar el usuario
    const user = await this.usersService.findEntityByEmail(email);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Obtener los roles válidos para esta aplicación
    const validRoles = await this.applicationsService.findRolesByApplicationName(applicationName);

    // Buscar el rol activo para el contrato seleccionado
    const rolesForContract = (user.userRoles || []).filter(ur =>
      ur.status === 'ACTIVE' &&
      ur.contractId === contractId &&
      validRoles.includes(ur.role?.strName)
    );
    const userRoleForContract = preferredRole
      ? rolesForContract.find(ur => ur.role?.strName === preferredRole)
      : AuthService.preferStaffRole(rolesForContract);

    if (!userRoleForContract) {
      throw new UnauthorizedException('No valid role found for selected contract');
    }
    // El rol de cliente solo sirve cuando lo pide la tienda (preferredRole)
    if (!preferredRole && AuthService.CUSTOMER_ROLES.includes(userRoleForContract.role?.strName || '')) {
      throw AuthService.customerOnly([userRoleForContract]);
    }

    const activeRole = userRoleForContract.role;

    // Validar cambio de contraseña
    const mustChangePassword = !!user.mustChangePassword;
    const now = new Date();
    const expirationDate = new Date(user.lastPasswordChange || now);
    expirationDate.setDate(expirationDate.getDate() + 90);
    const passwordExpired = now > expirationDate;

    // Generar token con tenantId basado en el propietario del contrato seleccionado
    const contractOwnerComplete = userRoleForContract.contract?.user;
    let tenantId = contractOwnerComplete?.id || user.id;
    
    if (!contractOwnerComplete) {
      const dependency = user.principals?.find(p => p.status === 'ACTIVE');
      if (dependency) {
        tenantId = dependency.principalUserId;
      }
    }
    let codePrefix = userRoleForContract.contract?.codePrefix || null;

    const payload = { 
      sub: user.id, 
      email: user.strUserName,
      tenantId: tenantId,
      contractId: contractId,
      rol: activeRole.strName,
      image: this.avatarFor(user)
    };
    const token = this.jwtService.sign(payload);

    // Log login exitoso
    await this.logsService.info(
      LogAction.LOGIN,
      `User logged in with contract: ${user.strUserName}`,
      user.id,
      null,
      { 
        application: applicationName,
        role: activeRole.strName,
        contractId: contractId,
        userStatus: user.strStatus
      }
    );

    // Construir usuario
    const userWithoutSensitiveData: AuthenticatedUser & {
      mustChangePassword?: boolean;
      passwordExpired?: boolean;
      isAuthorizedSigner?: boolean;
    } = {
      id: user.id,
      email: user.strUserName,
      image: this.avatarFor(user),
      name: user.strUserName,
      rol: activeRole.strName,
      rolDescription: activeRole.strDescription1 || '',
      // Incluir el flag de firmante (igual que el login normal). Sin esto, las
      // apps que llegan por login/complete (FactoNet) reciben undefined y no
      // muestran el botón de firmar, aunque el usuario sí sea firmante.
      isAuthorizedSigner: await this.usersService.isUserAuthorizedSigner(user.id),
      mustChangePassword,
      passwordExpired,
    };

    if (user.basicData?.strPersonType === 'N') {
      userWithoutSensitiveData.firstName = user.basicData?.naturalPersonData?.firstName || '';
      userWithoutSensitiveData.secondName = user.basicData?.naturalPersonData?.secondName || '';
    }

    if (user.basicData?.strPersonType === 'J') {
      userWithoutSensitiveData.businessName = user.basicData?.legalEntityData?.businessName || '';
    }

    return {
      access_token: token,
      user: userWithoutSensitiveData,
      contract: {
        codePrefix: codePrefix,
        clientName: userRoleForContract.contract?.user?.basicData?.strPersonType === 'N'
          ? `${userRoleForContract.contract.user.basicData.naturalPersonData?.firstName || ''} ${userRoleForContract.contract.user.basicData.naturalPersonData?.firstSurname || ''}`.trim()
          : userRoleForContract.contract?.user?.basicData?.legalEntityData?.businessName || null,
        packageName: userRoleForContract.contract?.package?.name || null,
      }
    };
  }
}
