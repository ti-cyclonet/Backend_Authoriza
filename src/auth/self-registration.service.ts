import { ContractService } from '../contract/contract.service';
import { OnpremRequestsService } from '../onprem-licenses/onprem-requests.service';
import {
  Injectable,
  Optional,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  Logger,
  HttpException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../users/entities/user.entity';
import { Contract } from '../contract/entities/contract.entity';
import { Package } from '../package/entities/package.entity';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { UserRole } from '../user-roles/entities/user-role.entity';
import { Rol } from '../roles/entities/rol.entity';
import { BasicData } from '../basic-data/entities/basic-data.entity';
import { NaturalPersonData } from '../natural-person-data/entities/natural-person-data.entity';
import { LegalEntityData } from '../legal-entity-data/entities/legal-entity-data.entity';
import { DocumentType } from '../document-types/entities/document-type.entity';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { PaymentMode } from '../contract/enums/payment-mode.enum';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LogsService } from '../logs/logs.service';
import { LogAction } from '../logs/entities/log.entity';
import { SelfRegisterDto, VerifyRegistrationDto } from './dto/self-register.dto';
import { assertSelfService, isFreeContract } from '../package/custom-price';
import { recordPlanChange } from '../dashboard/ecosystem/plan-changes';
import { ConsentsService, ConsentInput, RequestMeta } from '../consents/consents.service';
import { AppRegistrationInput, BASE_APPS, BaseApp } from './base-apps';
import { usageAccessState, findUsageContract, createUsageContract, linkUsageRoles } from './usage-contracts';
import { inoutLoginUrl } from '../common/app-urls';
import { BusinessPartnersService } from '../business-partners/business-partners.service';

/** Apps cuyo backend puede cambiar el plan con la sesión de la app (internal/upgrade-plan). */
const APPS_PLAN_INTERNO = ['kiri', 'kotiza'];


/** Firma del cliente tomada de la aceptación de Términos + Habeas Data al contratar. */
interface ClientSignature {
  at: Date;
  by: string;
  userId: string;
  ip: string;
}

/** App y login a los que se envía al usuario tras verificar su correo, según su plan. */
export function appTarget(contract: { package?: { targetApplication?: string | null } | null } | null): { name: string; loginUrl: string } {
  const app = String(contract?.package?.targetApplication || '').toLowerCase();
  if (app === 'factonet') return { name: 'FactoNet', loginUrl: process.env.FACTONET_LOGIN_URL || 'https://billing.cyclonet.com.co/login' };
  return { name: 'InOut', loginUrl: inoutLoginUrl() };
}

@Injectable()
export class SelfRegistrationService {
  private readonly logger = new Logger(SelfRegistrationService.name);

  constructor(
    @InjectRepository(User) private userRepository: Repository<User>,
    @InjectRepository(Contract) private contractRepository: Repository<Contract>,
    @InjectRepository(Package) private packageRepository: Repository<Package>,
    @InjectRepository(UserDependency) private userDependencyRepository: Repository<UserDependency>,
    @InjectRepository(UserRole) private userRoleRepository: Repository<UserRole>,
    @InjectRepository(Rol) private rolRepository: Repository<Rol>,
    @InjectRepository(BasicData) private basicDataRepository: Repository<BasicData>,
    @InjectRepository(DocumentType) private documentTypeRepository: Repository<DocumentType>,
    private dataSource: DataSource,
    private entityCodeService: EntityCodeService,
    private notificationsService: NotificationsService,
    private logsService: LogsService,
    private consentsService: ConsentsService,
    @Optional() private contractService?: ContractService,
    @Optional() private businessPartners?: BusinessPartnersService,
    @Optional() private onpremRequests?: OnpremRequestsService,
  ) {}

  async register(dto: SelfRegisterDto, meta: RequestMeta = {}) {
    // Contratar un paquete exige aceptar los Términos del Servicio y la
    // autorización de tratamiento de datos de CycloNet (responsable).
    this.consentsService.assertAccepted(dto);
    // 1. Validate package exists
    const pkg = await this.packageRepository.findOne({
      where: { id: dto.packageId },
      relations: ['usageLimitVariables'],
    });
    if (!pkg) throw new BadRequestException('Paquete no encontrado');
    assertSelfService(pkg);

    // 2. Check email uniqueness
    const principalExists = await this.userRepository.findOne({
      where: { strUserName: dto.principal.email },
    });
    if (principalExists)
      throw new ConflictException('El email del propietario ya está registrado');

    if (dto.dependent) {
      const dependentExists = await this.userRepository.findOne({
        where: { strUserName: dto.dependent.email },
      });
      if (dependentExists)
        throw new ConflictException('El email del operador ya está registrado');
    }

    // 3. Resolve document type IDs
    const principalDocType = await this.documentTypeRepository.findOne({
      where: { documentType: dto.principal.documentType },
    });

    const dependentDocTypeCode = dto.dependent?.documentType || 'CC';
    const dependentDocType = dto.dependent
      ? await this.documentTypeRepository.findOne({
          where: { documentType: dependentDocTypeCode },
        })
      : null;

    // 3.1 Validate document number uniqueness
    if (dto.principal.documentNumber && principalDocType) {
      const existingDocument = await this.basicDataRepository.findOne({
        where: {
          documentTypeId: principalDocType.id,
          documentNumber: dto.principal.documentNumber,
        },
        relations: ['user'],
      });

      if (existingDocument) {
        const ownerEmail = existingDocument.user?.strUserName || '';
        const maskedEmail = ownerEmail
          ? ownerEmail.replace(/(.{2})(.*)(@.*)/, '$1***$3')
          : '';
        throw new ConflictException(
          `El número de documento ${dto.principal.documentType} ${dto.principal.documentNumber} ya está registrado` +
          (maskedEmail ? ` con el correo ${maskedEmail}` : '') +
          '. Si esta cuenta te pertenece, inicia sesión con tu correo registrado.',
        );
      }
    }

    if (dto.dependent && dto.dependent.documentNumber && dependentDocType) {
      const existingDepDocument = await this.basicDataRepository.findOne({
        where: {
          documentTypeId: dependentDocType.id,
          documentNumber: dto.dependent.documentNumber,
        },
      });

      if (existingDepDocument) {
        throw new ConflictException(
          `El número de documento del operador (${dependentDocTypeCode} ${dto.dependent.documentNumber}) ya está registrado en la plataforma.`,
        );
      }
    }
    // 4. Execute in transaction
    const result = await this.dataSource.transaction(async (manager) => {
      const hashedPassword = await bcrypt.hash('1234567890', 10);

      // 4.1 Create principal user
      const principalCode = await this.entityCodeService.generateCode('User');
      const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
      const verificationExpires = new Date();
      verificationExpires.setHours(verificationExpires.getHours() + 24);

      const principalUser = manager.create(User, {
        strUserName: dto.principal.email,
        strPassword: hashedPassword,
        code: principalCode,
        strStatus: 'UNCONFIRMED',
        isVerified: false,
        // Registro de una sola cuenta: el titular firma sus propios contratos.
        // Con operador, el firmante es el operador (dependencia, paso 4.7).
        isAuthorizedSigner: !dto.dependent,
        mustChangePassword: true,
        lastPasswordChange: new Date(),
        verificationCode,
        verificationExpires,
      });
      const savedPrincipal = await manager.save(principalUser);

      // 4.2 Create BasicData for principal
      const basicData = manager.create(BasicData, {
        strPersonType: dto.principal.personType as 'N' | 'J',
        strStatus: 'ACTIVE',
        documentTypeId: principalDocType?.id || null,
        documentNumber: dto.principal.documentNumber,
        user: savedPrincipal,
      });
      const savedBasicData = await manager.save(basicData);

      // Update principal user with basicData reference
      savedPrincipal.basicData = savedBasicData;
      await manager.save(savedPrincipal);
      // 4.3 Create person-specific data
      if (dto.principal.personType === 'N') {
        const naturalData = manager.create(NaturalPersonData, {
          firstName: dto.principal.firstName || '',
          secondName: dto.principal.secondName || null,
          firstSurname: dto.principal.firstSurname || '',
          secondSurname: dto.principal.secondSurname || null,
          birthDate: dto.principal.birthdate ? new Date(dto.principal.birthdate) : null,
          sex: dto.principal.gender || null,
          maritalStatus: dto.principal.civilStatus || null,
          phone: dto.principal.phone || null,
          basicData: savedBasicData,
        });
        await manager.save(naturalData);
      } else {
        const legalData = manager.create(LegalEntityData, {
          businessName: dto.principal.businessName || '',
          webSite: dto.principal.website || null,
          contactName: dto.principal.contactName || null,
          contactEmail: dto.principal.contactEmail || dto.principal.email,
          contactPhone: dto.principal.phone || '',
          basicData: savedBasicData,
        });
        await manager.save(legalData);
      }

      // 4.4 Create dependent user — OPCIONAL. Nueva politica de registro: se
      // crea una sola cuenta (el principal), que recibe todos los roles
      // operativos (accountOwner, adminInout, adminInvoices, userShotra). El
      // operador/dependiente ya no se crea automaticamente aqui; el propio
      // principal puede crearlo despues desde el modulo "Usuarios". Se
      // conserva este bloque, guardado tras `if (dto.dependent)`, para no
      // afectar el flujo anterior si algun caller sigue enviando `dependent`.
      let savedDependent: User | null = null;
      if (dto.dependent) {
        const dependentCode = await this.entityCodeService.generateCode('User');
        const depVerificationCode = Math.floor(100000 + Math.random() * 900000).toString();
        const depVerificationExpires = new Date();
        depVerificationExpires.setHours(depVerificationExpires.getHours() + 24);

        const dependentUser = manager.create(User, {
          strUserName: dto.dependent.email,
          strPassword: hashedPassword,
          code: dependentCode,
          strStatus: 'UNCONFIRMED',
          isVerified: false,
          mustChangePassword: true,
          lastPasswordChange: new Date(),
          verificationCode: depVerificationCode,
          verificationExpires: depVerificationExpires,
        });
        savedDependent = await manager.save(dependentUser);

        // 4.5 Create BasicData for dependent
        const depBasicData = manager.create(BasicData, {
          strPersonType: 'N',
          strStatus: 'ACTIVE',
          documentTypeId: dependentDocType?.id || null,
          documentNumber: dto.dependent.documentNumber || '',
          user: savedDependent,
        });
        const savedDepBasicData = await manager.save(depBasicData);

        // Update dependent user with basicData reference
        savedDependent.basicData = savedDepBasicData;
        await manager.save(savedDependent);

        const depNaturalData = manager.create(NaturalPersonData, {
          firstName: dto.dependent.firstName,
          secondName: dto.dependent.secondName || null,
          firstSurname: dto.dependent.firstSurname,
          secondSurname: dto.dependent.secondSurname || null,
          birthDate: dto.dependent.birthdate ? new Date(dto.dependent.birthdate) : null,
          sex: dto.dependent.gender || null,
          maritalStatus: dto.dependent.civilStatus || null,
          phone: dto.dependent.phone || null,
          basicData: savedDepBasicData,
        });
        await manager.save(depNaturalData);
      }

      // 4.6 Create contract
      const contractCode = await this.entityCodeService.generateCode('Contract');
      const today = new Date();
      const nDiasUso = pkg.usageLimitVariables?.find(
        (v) => v.variableName === 'nDiasUso',
      );
      let endDate: Date | null = null;
      if (nDiasUso && nDiasUso.maxValue > 0) {
        endDate = new Date(today);
        endDate.setDate(endDate.getDate() + nDiasUso.maxValue);
      }

      // Generate codePrefix from principal name
      const principalName = dto.principal.businessName || dto.principal.firstName || dto.principal.email;
      const codePrefix = await this.generateUniqueCodePrefix(principalName, manager);

      const contract = manager.create(Contract, {
        code: contractCode,
        user: { id: savedPrincipal.id } as any,
        package: { id: dto.packageId } as any,
        value: (pkg.price || 0) * 12,
        mode: PaymentMode.MONTHLY,
        payday: 1,
        startDate: today,
        endDate,
        status: pkg.isBillable ? ContractStatus.PENDING : ContractStatus.ACTIVE,
        issuedAt: new Date(),
        codePrefix,
        businessSector: dto.businessSector || 'general',
        // Planes de FactoNet: el primer mes es gratis (lo descuenta el generador de facturas)
        freeMonthsCredit: pkg.isBillable && String(pkg.targetApplication || '').toLowerCase() === 'factonet' ? 1 : 0,
      });
      // Plan pago elegido al registrarse: aceptar los Términos y la autorización
      // de datos (exigidos arriba) ES la firma del cliente, como en el cambio de
      // plan. El contrato se activa al confirmar el correo; la firma de CycloNet
      // es una contrafirma posterior.
      if (pkg.isBillable && Number(pkg.price) > 0) {
        contract.clientSignedAt = new Date();
        contract.clientSignedBy = dto.principal.email;
        contract.clientSignedByUserId = savedPrincipal.id;
        contract.clientSignedIp = meta.ipAddress || 'unknown';
      }
      const savedContract = await manager.save(contract);

      // 4.7 Create user dependency (solo si se creo un operador; admin queda
      // auto-designado como firmante autorizado)
      if (savedDependent) {
        const dependency = manager.create(UserDependency, {
          principalUserId: savedPrincipal.id,
          dependentUserId: savedDependent.id,
          status: 'ACTIVE',
          isAuthorizedSigner: true,
        });
        await manager.save(dependency);
      }

      // 4.8 Assign accountOwner role to principal
      const accountOwnerRole = await manager.findOne(Rol, {
        where: { strName: 'accountOwner' },
      });
      if (accountOwnerRole) {
        await manager.save(
          manager.create(UserRole, {
            userId: savedPrincipal.id,
            roleId: accountOwnerRole.id,
            contractId: savedContract.id,
            status: 'ACTIVE',
          }),
        );
      }

      return {
        principalUser: savedPrincipal,
        dependentUser: savedDependent,
        contract: savedContract,
      };
    });

    // 5. Send verification emails (outside transaction)
    const apiBaseUrl = process.env.VERIFICATION_BASE_URL || process.env.BACKEND_URL || 'http://localhost:3000/api';
    const year = new Date().getFullYear().toString();
    const applicationName = pkg.targetApplication || 'CycloNet';

    // 5.1 Email to principal
    try {
      const customerName =
        dto.principal.firstName || dto.principal.businessName || 'Usuario';
      const verificationUrl = `${apiBaseUrl}/auth/verify-registration?email=${encodeURIComponent(dto.principal.email)}&code=${result.principalUser.verificationCode}`;

      await this.notificationsService.sendByTemplate(
        'USER_VERIFICATION',
        dto.principal.email,
        { customerName, verificationUrl, year, applicationName },
      );
    } catch (err) {
      this.logger.warn(`Failed to send verification email to principal: ${err.message}`);
    }

    // 5.2 Email to dependent (solo si se registro un operador)
    if (dto.dependent && result.dependentUser) {
      try {
        const depName = dto.dependent.firstName || 'Operador';
        const depVerificationUrl = `${apiBaseUrl}/auth/verify-registration?email=${encodeURIComponent(dto.dependent.email)}&code=${result.dependentUser.verificationCode}`;

        await this.notificationsService.sendByTemplate(
          'USER_VERIFICATION',
          dto.dependent.email,
          { customerName: depName, verificationUrl: depVerificationUrl, year, applicationName },
        );
      } catch (err) {
        this.logger.warn(`Failed to send verification email to dependent: ${err.message}`);
      }
    }

    // 5.3 Notify adminFactonet users about the new contract
    // For paid packages: notify immediately (contract needs admin management)
    // For free packages: notify after both emails verified (contract auto-activates)
    const isBillablePackage = (pkg as any).isBillable !== false && Number(pkg.price) > 0;
    if (isBillablePackage) {
      this.notifyAdminFactonetUsers(result.contract, dto, pkg).catch(err =>
        this.logger.warn(`Failed to notify adminFactonet: ${err.message}`)
      );
    }

    await this.consentsService.record({
      userId: result.principalUser.id,
      email: dto.principal.email,
      tenantId: null,
      application: pkg.targetApplication || 'Inout',
      source: 'LANDING_REGISTER',
      consents: dto,
      meta,
    });

    // Código del socio comercial (opcional): nunca frena el registro
    const partner = isBillablePackage && dto.partnerCode
      ? await this.capturePartner(dto.partnerCode, result.contract.id, 'REGISTRO')
      : undefined;

    return {
      success: true,
      message: result.dependentUser
        ? 'Registro exitoso. Ambos correos deben ser confirmados para activar el contrato.'
        : 'Registro exitoso. Confirma tu correo para activar tu contrato.',
      verificationRequired: true,
      data: {
        principalUserId: result.principalUser.id,
        dependentUserId: result.dependentUser?.id ?? null,
        contractId: result.contract.id,
        ...(partner ? { partner } : {}),
      },
    };
  }

  async verifyRegistration(dto: VerifyRegistrationDto) {
    const user = await this.userRepository.findOne({
      where: { strUserName: dto.email },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.isVerified)
      return { success: true, message: 'Email ya verificado', contractActivated: true };

    if (user.verificationCode !== dto.code)
      throw new BadRequestException('Código inválido');
    if (user.verificationExpires && new Date() > user.verificationExpires)
      throw new BadRequestException('Código expirado. Solicita uno nuevo.');

    const result = await this.dataSource.transaction(async (manager) => {
      // Mark this user as verified
      user.isVerified = true;
      user.verificationCode = null;
      user.verificationExpires = null;
      user.strStatus = 'CONFIRMED';
      await manager.save(user);

      // Determine if this user is a principal or dependent
      // Check if there's a contract where this user is the principal
      let contract = await manager.findOne(Contract, {
        where: { user: { id: user.id } },
        relations: ['package', 'package.usageLimitVariables'],
      });

      let isPrincipal = !!contract;
      let principalUserId = user.id;

      // If not a principal, check if this user is a dependent
      if (!contract) {
        const dependency = await manager.findOne(UserDependency, {
          where: { dependentUserId: user.id, status: 'ACTIVE' },
        });
        if (dependency) {
          principalUserId = dependency.principalUserId;
          contract = await manager.findOne(Contract, {
            where: { user: { id: principalUserId } },
            relations: ['package', 'package.usageLimitVariables'],
          });
        }
      }

      if (!contract) throw new NotFoundException('Contrato no encontrado');

      // Check if BOTH users are verified
      const dependency = await manager.findOne(UserDependency, {
        where: { principalUserId, status: 'ACTIVE' },
      });

      let principalVerified = false;
      let dependentVerified = false;

      if (principalUserId === user.id) {
        // Current user is the principal
        principalVerified = true; // Just verified above
        if (dependency) {
          const depUser = await manager.findOne(User, { where: { id: dependency.dependentUserId } });
          dependentVerified = !!depUser?.isVerified;
        } else {
          // Registro de una sola cuenta (sin operador automatico): no hay a
          // quien esperar, el principal recibe directamente todos los roles.
          dependentVerified = true;
        }
      } else {
        // Current user is the dependent
        dependentVerified = true; // Just verified above
        const princUser = await manager.findOne(User, { where: { id: principalUserId } });
        principalVerified = !!princUser?.isVerified;
      }

      const bothVerified = principalVerified && dependentVerified;

      // Determine if free package
      const nDiasUso = contract.package?.usageLimitVariables?.find(
        (v) => v.variableName === 'nDiasUso',
      );
      const isFree =
        isFreeContract(contract.package, contract.value) ||
        (nDiasUso && nDiasUso.maxValue > 0);

      let contractActivated = false;

      // When both verified: assign roles (always) and activate contract (if free)
      if (bothVerified) {
        // Destinatario de los roles operativos: el dependiente si existe
        // (flujo anterior de dos cuentas), o el propio principal si el
        // registro es de una sola cuenta (nueva politica: el principal queda
        // con accountOwner + adminInout + adminInvoices + userShotra).
        const operationalUserId = dependency ? dependency.dependentUserId : principalUserId;
        const isFactonetPlan = String(contract.package?.targetApplication || '').toLowerCase() === 'factonet';

        // Planes de FactoNet: el rol de la empresa (contabilidad + sus facturas
        // con CycloNet). No recibe roles de InOut.
        if (isFactonetPlan) {
          const empresaRole = await manager.findOne(Rol, { where: { strName: 'empresaFactonet' } });
          if (empresaRole) {
            const existingEmpresa = await manager.findOne(UserRole, {
              where: { userId: operationalUserId, roleId: empresaRole.id, contractId: contract.id },
            });
            if (!existingEmpresa) {
              await manager.save(manager.create(UserRole, {
                userId: operationalUserId, roleId: empresaRole.id, contractId: contract.id, status: 'ACTIVE',
              }));
            }
          }
        }

        const adminInoutRole = isFactonetPlan ? null : await manager.findOne(Rol, {
          where: { strName: 'adminInout' },
        });
        if (adminInoutRole) {
          const existingRole = await manager.findOne(UserRole, {
            where: {
              userId: operationalUserId,
              roleId: adminInoutRole.id,
              contractId: contract.id,
            },
          });
          if (!existingRole) {
            await manager.save(
              manager.create(UserRole, {
                userId: operationalUserId,
                roleId: adminInoutRole.id,
                contractId: contract.id,
                status: 'ACTIVE',
              }),
            );
          }
        }

        // Also assign adminInvoices role from Factonet (en planes de FactoNet ya
        // lo cubre empresaFactonet)
        const adminInvoicesRole = isFactonetPlan ? null : await manager.findOne(Rol, {
          where: { strName: 'adminInvoices' },
        });
        if (adminInvoicesRole) {
          const existingFactonetRole = await manager.findOne(UserRole, {
            where: {
              userId: operationalUserId,
              roleId: adminInvoicesRole.id,
              contractId: contract.id,
            },
          });
          if (!existingFactonetRole) {
            await manager.save(
              manager.create(UserRole, {
                userId: operationalUserId,
                roleId: adminInvoicesRole.id,
                contractId: contract.id,
                status: 'ACTIVE',
              }),
            );
          }
        }

        // BONUS CycloNet: si el contrato es de InOut, quien opera InOut
        // (operationalUserId) obtiene acceso gratuito a Shotra (rol userShotra
        // / plan FREE) para publicar solicitudes de domicilio desde InOut.
        //
        // PERMANENTE (contractId = null): sobrevive aunque el contrato de InOut
        // se cancele, para dejar al operador activo en Shotra (corazón del
        // ecosistema) haciendo solicitudes. Idempotente.
        if (contract.package?.targetApplication?.toLowerCase() === 'inout') {
          const userShotraRole = await manager.findOne(Rol, {
            where: { strName: 'userShotra' },
          });
          if (userShotraRole) {
            const existingShotraRole = await manager.findOne(UserRole, {
              where: { userId: operationalUserId, roleId: userShotraRole.id },
            });
            if (!existingShotraRole) {
              await manager.save(
                manager.create(UserRole, {
                  userId: operationalUserId,
                  roleId: userShotraRole.id,
                  contractId: null,
                  status: 'ACTIVE',
                }),
              );
            }
          }
        }

        // Activate contract only if free package
        if (isFree) {
          contract.status = ContractStatus.ACTIVE;
          if (nDiasUso && nDiasUso.maxValue > 0) {
            contract.startDate = new Date();
            const end = new Date();
            end.setDate(end.getDate() + nDiasUso.maxValue);
            contract.endDate = end;
          }
          await manager.save(contract);

          // Activate both users
          const princUser = await manager.findOne(User, { where: { id: principalUserId } });
          if (princUser) {
            princUser.strStatus = 'ACTIVE';
            await manager.save(princUser);
          }
          if (dependency) {
            const depUser = await manager.findOne(User, { where: { id: dependency.dependentUserId } });
            if (depUser) {
              depUser.strStatus = 'ACTIVE';
              await manager.save(depUser);
            }
          }

          contractActivated = true;
        }
      }

      return { contract, isFree, contractActivated, bothVerified };
    });

    // Plan pago firmado por aceptación al registrarse: con los correos
    // confirmados queda activo (activateIfClientSigned activa también a los usuarios).
    if (result.bothVerified && !result.isFree && result.contract.clientSignedAt
        && result.contract.status !== ContractStatus.ACTIVE && this.contractService) {
      try {
        const full = await this.contractService.findOne(result.contract.id);
        const activated = await this.contractService.activateIfClientSigned(full);
        if (activated.status === ContractStatus.ACTIVE) {
          return {
            success: true,
            message: '¡Registro completado! Al aceptar los Términos y la autorización de datos firmaste tu contrato y tu plan ya está activo. Ya puedes iniciar sesión.',
            contractActivated: true,
            appName: appTarget(result.contract).name,
            loginUrl: appTarget(result.contract).loginUrl,
            data: {
              contractCode: activated.code,
              packageName: result.contract.package?.name || '',
              startDate: activated.startDate ? String(activated.startDate) : null,
              endDate: activated.endDate ? String(activated.endDate) : null,
            },
          };
        }
      } catch (err) {
        this.logger.warn(`No se pudo activar el contrato ${result.contract.code}: ${err.message}`);
      }
    }

    if (result.contractActivated) {
      // Notify adminFactonet about the activated free contract
      this.notifyAdminFreeContractActivated(result.contract).catch(err =>
        this.logger.warn(`Failed to notify adminFactonet about free contract: ${err.message}`)
      );

      return {
        success: true,
        message: '¡Registro completado! Ya puedes iniciar sesión.',
        contractActivated: true,
        appName: appTarget(result.contract).name,
        loginUrl: appTarget(result.contract).loginUrl,
        data: {
          contractCode: result.contract.code,
          packageName: result.contract.package?.name || '',
          startDate: result.contract.startDate ? String(result.contract.startDate) : null,
          endDate: result.contract.endDate ? String(result.contract.endDate) : null,
        },
      };
    }

    return {
      success: true,
      message: !result.bothVerified
        ? 'Email verificado. Falta que el otro usuario confirme su correo para activar el contrato.'
        : appTarget(result.contract).name === 'FactoNet'
          ? 'Email verificado. Ingresa a FactoNet y firma tu contrato: tu plan se activa en cuanto lo firmes, y el primer mes es gratis.'
          : 'Email verificado. Ingresa y firma tu contrato: tu plan se activa en cuanto lo firmes.',
      contractActivated: false,
      appName: appTarget(result.contract).name,
      loginUrl: appTarget(result.contract).loginUrl,
      data: {
        contractCode: result.contract.code,
        packageName: result.contract.package?.name || '',
        startDate: result.contract.startDate ? String(result.contract.startDate) : null,
        endDate: result.contract.endDate ? String(result.contract.endDate) : null,
      },
    };
  }

  async resendVerificationCode(email: string) {
    const user = await this.userRepository.findOne({
      where: { strUserName: email },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.isVerified) throw new BadRequestException('Email ya verificado');

    const newCode = Math.floor(100000 + Math.random() * 900000).toString();
    const newExpires = new Date();
    newExpires.setHours(newExpires.getHours() + 24);

    user.verificationCode = newCode;
    user.verificationExpires = newExpires;
    await this.userRepository.save(user);

    try {
      const year = new Date().getFullYear().toString();
      const apiBaseUrl = process.env.VERIFICATION_BASE_URL || process.env.BACKEND_URL || 'http://localhost:3000/api';
      const verificationUrl = `${apiBaseUrl}/auth/verify-registration?email=${encodeURIComponent(email)}&code=${newCode}`;
      await this.notificationsService.sendByTemplate(
        'USER_VERIFICATION',
        email,
        { customerName: 'Usuario', verificationUrl, year, applicationName: 'CycloNet' },
      );
    } catch (err) {
      this.logger.warn(`Failed to resend verification: ${err.message}`);
    }

    return { message: 'Código reenviado exitosamente.' };
  }

  /**
   * Generates a unique 3-letter code prefix from the principal's name.
   * Extracts consonants from the name, then tries combinations until finding an available one.
   */
  private async generateUniqueCodePrefix(name: string, manager: any): Promise<string> {
    // Clean name: uppercase, only letters
    const cleanName = name.toUpperCase().replace(/[^A-Z]/g, '');
    
    if (cleanName.length < 3) {
      // If name is too short, pad with random letters
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      let padded = cleanName;
      while (padded.length < 3) {
        padded += alphabet[Math.floor(Math.random() * 26)];
      }
      return await this.findAvailablePrefix(padded.substring(0, 3), manager);
    }

    // Strategy 1: First 3 consonants from the name
    const consonants = cleanName.replace(/[AEIOU]/g, '');
    if (consonants.length >= 3) {
      const prefix = consonants.substring(0, 3);
      const isAvailable = await this.isPrefixAvailable(prefix, manager);
      if (isAvailable) return prefix;
    }

    // Strategy 2: First letter + 2 consonants
    const prefix2 = cleanName[0] + consonants.substring(0, 2);
    if (prefix2.length === 3) {
      const isAvailable = await this.isPrefixAvailable(prefix2, manager);
      if (isAvailable) return prefix2;
    }

    // Strategy 3: First 3 letters of the name
    const prefix3 = cleanName.substring(0, 3);
    const isAvailable3 = await this.isPrefixAvailable(prefix3, manager);
    if (isAvailable3) return prefix3;

    // Strategy 4: Try random combinations from name letters
    return await this.findAvailablePrefix(cleanName, manager);
  }

  private async findAvailablePrefix(source: string, manager: any): Promise<string> {
    const letters = source.toUpperCase().replace(/[^A-Z]/g, '');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    
    // Try up to 50 combinations
    for (let attempt = 0; attempt < 50; attempt++) {
      let prefix = '';
      if (attempt < letters.length - 2) {
        // Use sequential 3-char windows from the source
        prefix = letters.substring(attempt, attempt + 3);
      } else {
        // Generate random from source letters + alphabet
        const pool = letters + alphabet;
        for (let i = 0; i < 3; i++) {
          prefix += pool[Math.floor(Math.random() * pool.length)];
        }
      }

      if (prefix.length === 3) {
        const isAvailable = await this.isPrefixAvailable(prefix, manager);
        if (isAvailable) return prefix;
      }
    }

    // Fallback: random 3 letters
    let fallback = '';
    for (let i = 0; i < 3; i++) {
      fallback += alphabet[Math.floor(Math.random() * 26)];
    }
    return fallback;
  }

  private async isPrefixAvailable(prefix: string, manager: any): Promise<boolean> {
    const existing = await manager
      .createQueryBuilder(Contract, 'contract')
      .where('contract.codePrefix = :prefix', { prefix })
      .getOne();
    return !existing;
  }

  async upgradePlan(email: string, password: string, packageId: string, consents: ConsentInput = {}, meta: RequestMeta = {}, billingCycle: 'monthly' | 'annual' = 'monthly', firstInvoiceDiscountPct = 0, partnerCode?: string) {
    // 1. Find user and validate password
    const user = await this.userRepository.findOne({
      where: { strUserName: email },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const isPasswordValid = await bcrypt.compare(password, user.strPassword);
    if (!isPasswordValid) throw new BadRequestException('Contraseña incorrecta');

    const result: any = await this.upgradePlanForUser(user, packageId, consents, meta, billingCycle, firstInvoiceDiscountPct);
    // Código del socio comercial: cuenta si este es el primer contrato pago del cliente
    if (partnerCode && result?.contractCode) {
      const contract = await this.contractRepository.findOne({ where: { code: result.contractCode } });
      if (contract) result.partner = await this.capturePartner(partnerCode, contract.id, 'CAMBIO_PLAN');
    }
    return result;
  }

  /** Registra el código del socio comercial en el contrato. Si algo falla, el registro sigue. */
  private async capturePartner(code: string, contractId: string, source: 'REGISTRO' | 'CAMBIO_PLAN') {
    if (!this.businessPartners) return undefined;
    try {
      return await this.businessPartners.captureReferral(code, contractId, source);
    } catch (err: any) {
      this.logger.warn(`Partner code ${code} on contract ${contractId}: ${err?.message || err}`);
      return { applied: false, reason: 'No se pudo registrar el código del socio.' };
    }
  }

  /**
   * Cambio de plan pedido por el backend de Kiri o de Kotiza (clave interna)
   * con la sesión de esa app: sin contraseña. La aceptación de Términos +
   * tratamiento de datos es la firma del cliente (obligatoria aquí) y el plan
   * queda activo de inmediato. Solo planes de esas apps que se ofrecen en la
   * landing.
   */
  async upgradePlanInternal(email: string, packageId: string, consents: ConsentInput, meta: RequestMeta, billingCycle: 'monthly' | 'annual' = 'monthly', firstInvoiceDiscountPct = 0) {
    const user = await this.userRepository.findOne({ where: { strUserName: email } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    const pkg = await this.packageRepository.findOne({ where: { id: packageId } });
    if (!pkg || !pkg.showInLanding || !APPS_PLAN_INTERNO.includes(String((pkg as any).targetApplication || '').toLowerCase())) {
      throw new BadRequestException('Ese plan no está disponible.');
    }
    if (!this.consentsService.hasConsents(consents)) {
      throw new BadRequestException('Debes aceptar los Términos del Servicio y autorizar el tratamiento de tus datos.');
    }
    return this.upgradePlanForUser(user, packageId, consents, meta, billingCycle, firstInvoiceDiscountPct);
  }

  /**
   * Cambio de plan pedido desde dentro de una app (InOut) con la sesión vigente:
   * sin contraseña, pero solo el administrador de la cuenta, a un plan que se
   * ofrece en la landing de esa misma app y aceptando Términos + datos.
   */
  async upgradePlanFromApp(session: { id: string; rol?: string }, packageId: string, consents: ConsentInput, meta: RequestMeta, billingCycle: 'monthly' | 'annual' = 'monthly') {
    const rol = String(session.rol || '');
    if (!/^admin/i.test(rol) && rol !== 'accountOwner') {
      throw new ForbiddenException('Solo el administrador de la cuenta puede cambiar el plan.');
    }
    const user = await this.userRepository.findOne({ where: { id: session.id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const pkg = await this.packageRepository.findOne({ where: { id: packageId } });
    if (!pkg || !pkg.showInLanding) throw new BadRequestException('Ese plan no está disponible.');
    if (!this.consentsService.hasConsents(consents)) {
      throw new BadRequestException('Debes aceptar los Términos del Servicio y autorizar el tratamiento de tus datos.');
    }

    const pending = await this.findPendingUpgrade(user.id, pkg.targetApplication);
    // La firma del cliente es su propia aceptación: puede cambiar de idea hasta
    // que firme CycloNet.
    if (pending?.adminSignedAt) {
      throw new BadRequestException(`Ya tienes un cambio al plan "${pending.package?.name}" en firma. Termina ese proceso antes de pedir otro.`);
    }

    return this.upgradePlanForUser(user, packageId, consents, meta, billingCycle);
  }

  /**
   * Cambio de plan pendiente (contrato PENDING) del titular de la cuenta para
   * una app: el que se está firmando mientras el plan actual sigue vigente.
   */
  async findPendingUpgrade(userId: string, application?: string | null): Promise<Contract | null> {
    const ownerId = await this.accountOwnerId(userId);
    const pendings = await this.contractRepository.find({
      where: { user: { id: ownerId }, status: ContractStatus.PENDING },
      relations: ['package'],
      order: { createdAt: 'DESC' },
    });
    return pendings.find((c) => !application || c.package?.targetApplication?.toLowerCase() === application.toLowerCase()) ?? null;
  }

  /** Estado del cambio de plan pendiente, para mostrarlo en la app. */
  async pendingUpgradeStatus(userId: string, application?: string) {
    const c = await this.findPendingUpgrade(userId, application);
    if (!c) return { pending: null };
    return {
      pending: {
        contractCode: c.code,
        packageName: c.package?.displayName || c.package?.name,
        requestedAt: c.createdAt,
        issued: !!c.pdfUrl && !!c.issuedAt,
        adminSigned: !!c.adminSignedAt,
        clientSigned: !!c.clientSignedAt,
      },
    };
  }

  /** Titular de la cuenta: el propio usuario o, si es dependiente, su principal. */
  private async accountOwnerId(userId: string): Promise<string> {
    const own = await this.contractRepository.count({ where: { user: { id: userId } } });
    if (own) return userId;
    const dependency = await this.userDependencyRepository.findOne({ where: { dependentUserId: userId, status: 'ACTIVE' } });
    return dependency?.principalUserId || userId;
  }

  /** Un nuevo cambio de plan reemplaza al anterior que CycloNet aún no había firmado. */
  private async cancelUnsignedUpgrades(ownerId: string, application?: string | null) {
    const pendings = await this.contractRepository.find({
      where: { user: { id: ownerId }, status: ContractStatus.PENDING },
      relations: ['package'],
    });
    const unsigned = pendings.filter((c) => !c.adminSignedAt
      && (!application || c.package?.targetApplication === application));
    if (!unsigned.length) return;
    await this.contractRepository.update(unsigned.map((c) => c.id), { status: ContractStatus.CANCELLED });
    this.logger.log(`Cambio de plan reemplazado: ${unsigned.map((c) => c.code).join(', ')} cancelado(s)`);
  }

  private async upgradePlanForUser(user: User, packageId: string, consents: ConsentInput = {}, meta: RequestMeta = {}, billingCycle: 'monthly' | 'annual' = 'monthly', firstInvoiceDiscountPct = 0) {
    // 2. Validate package exists
    const pkg = await this.packageRepository.findOne({
      where: { id: packageId },
      relations: ['usageLimitVariables'],
    });
    if (!pkg) throw new BadRequestException('Paquete no encontrado');
    assertSelfService(pkg);

    // Aceptación de términos/datos al contratar el nuevo plan (opcional aquí:
    // Kiri también usa este endpoint y aún no la envía)
    if (this.consentsService.hasConsents(consents)) {
      await this.consentsService.record({
        userId: user.id, email: user.strUserName, tenantId: null,
        application: pkg.targetApplication || 'Inout', source: 'LANDING_UPGRADE', consents, meta,
      });
    }

    // Firma del cliente por aceptación: en los planes pagos de Kiri, aceptar los
    // Términos y la autorización de datos al contratar ES la firma del nuevo
    // contrato (queda con fecha, IP y usuario). Solo falta la del administrador.
    const clientSignature: ClientSignature | null = this.consentsService.hasConsents(consents)
      ? { at: new Date(), by: user.strUserName, userId: user.id, ip: meta.ipAddress || 'unknown' }
      : null;

    // 3. Validate not downgrading from paid to free
    const newPackageIsFree = Number(pkg.price) === 0 || (pkg as any).isBillable === false;

    // 4. Find user's active contract for the same application first
    const newTargetApplication = (pkg as any).targetApplication;
    let contract = await this.contractRepository.findOne({
      where: { user: { id: user.id }, package: { targetApplication: newTargetApplication } },
      relations: ['package', 'user'],
    });
    // If no contract for the same app, find any contract
    if (!contract) {
      contract = await this.contractRepository.findOne({
        where: { user: { id: user.id } },
        relations: ['package', 'user'],
      });
    }

    if (!contract) {
      // For Kiri packages: always create a direct contract with the user
      // Do NOT look for dependencies — Kiri contracts are personal
      const isKiriPackage = (pkg as any).targetApplication === 'Kiri';

      if (!isKiriPackage) {
        // For non-Kiri packages: check if user is a dependent and use principal's contract
        const dependency = await this.userDependencyRepository.findOne({
          where: { dependentUserId: user.id, status: 'ACTIVE' },
        });
        if (dependency) {
          const principalContract = await this.contractRepository.findOne({
            where: { user: { id: dependency.principalUserId } },
            relations: ['package', 'user'],
          });
          if (principalContract) {
            // Only upgrade principal's contract if it's for the same application
            const principalApp = principalContract.package?.targetApplication;
            const newApp = (pkg as any).targetApplication;
            if (principalApp && newApp && principalApp !== newApp) {
              // Different application — create a new contract for the principal
              const principalUser = await this.userRepository.findOne({ where: { id: dependency.principalUserId } });
              if (principalUser) {
                // El contrato es del titular; el rol (p. ej. empresaFactonet) es para quien lo pide
                return this.createContractForUpgrade(principalUser, pkg, packageId, billingCycle, 0, dependency.isAuthorizedSigner ? clientSignature : null, null, user.id);
              }
            }
            const currentIsPaid = Number(principalContract.package?.price) > 0 && (principalContract.package as any)?.isBillable !== false;
            if (currentIsPaid && newPackageIsFree) {
              throw new BadRequestException('No es posible cambiar de un plan pago a un plan gratuito.');
            }
            return this.executeUpgrade(principalContract, pkg, packageId, billingCycle, 0, dependency.isAuthorizedSigner ? clientSignature : null);
          }
        }
      }

      // No direct contract exists — create a new one for this user
      return this.createContractForUpgrade(user, pkg, packageId, billingCycle, firstInvoiceDiscountPct, clientSignature);
    }

    // If existing contract is for a different application, create a new contract
    // (e.g., user has Cyclon Plus and wants to try InOut FREE — keep both active)
    const existingTargetApp = contract.package?.targetApplication;
    if (newTargetApplication && existingTargetApp && newTargetApplication !== existingTargetApp) {
      return this.createContractForUpgrade(user, pkg, packageId, billingCycle, firstInvoiceDiscountPct, clientSignature);
    }

    const currentIsPaid = Number(contract.package?.price) > 0 && (contract.package as any)?.isBillable !== false;
    if (currentIsPaid && newPackageIsFree) {
      throw new BadRequestException('No es posible cambiar de un plan pago a un plan gratuito.');
    }

    return this.executeUpgrade(contract, pkg, packageId, billingCycle, firstInvoiceDiscountPct, clientSignature);
  }

  /**
   * Creates a brand new contract for a Kiri FREE user upgrading to a paid plan.
   * This happens when the user registered directly in Kiri (without going through
   * the InOut/Authoriza self-registration flow that creates a contract automatically).
   */
  private async createContractForUpgrade(user: User, pkg: Package, packageId: string, billingCycle: 'monthly' | 'annual' = 'monthly', firstInvoiceDiscountPct = 0, clientSignature: ClientSignature | null = null, previous: Contract | null = null, operatorUserId: string | null = null) {
    const contractCode = await this.entityCodeService.generateCode('Contract');
    const isFactonetPkg = String((pkg as any).targetApplication || '').toLowerCase() === 'factonet';
    // Primer plan de FactoNet de la cuenta (cliente de otra app que agrega la contabilidad): mes gratis
    const firstFactonetPlan = isFactonetPkg && !(await this.contractRepository.count({
      where: { user: { id: user.id }, package: { targetApplication: (pkg as any).targetApplication } },
    }));
    const today = new Date();
    const endDate = new Date(today);
    endDate.setFullYear(endDate.getFullYear() + 1);

    // Generate codePrefix from user email or name
    const userName = user.basicData?.legalEntityData?.businessName
      || user.basicData?.naturalPersonData?.firstName
      || user.strUserName.split('@')[0];
    // Cambio de plan de un contrato existente: conserva su prefijo (los códigos
    // de los documentos de la cuenta no cambian) y su sector.
    const codePrefix = previous?.codePrefix || await this.generateUniqueCodePrefix(userName, this.contractRepository.manager);

    // Paquete no facturable (DEV/FREE) -> valor 0; facturable -> valor del año.
    // Anual (si el paquete tiene precio anual): una sola factura por ese valor.
    const isNonBillablePkg = (pkg as any).isBillable === false || Number(pkg.price) === 0;
    const anual = billingCycle === 'annual' && pkg.annualPrice != null && Number(pkg.annualPrice) > 0;
    const contract = this.contractRepository.create({
      code: contractCode,
      user: { id: user.id } as any,
      package: { id: packageId } as any,
      value: isNonBillablePkg ? 0 : anual ? Number(pkg.annualPrice) : (pkg.price || 0) * 12,
      mode: anual ? PaymentMode.ANNUAL : PaymentMode.MONTHLY,
      payday: 1,
      startDate: today,
      endDate,
      status: pkg.isBillable ? ContractStatus.PENDING : ContractStatus.ACTIVE,
      issuedAt: new Date(),
      codePrefix,
      businessSector: previous?.businessSector || 'personal',
      // Descuento del primer mes (Kiri, invitado por un amigo): solo en pago
      // mensual de un paquete facturable, y como mucho 50%
      firstInvoiceDiscountPct: !isNonBillablePkg && !anual && firstInvoiceDiscountPct > 0 ? Math.min(firstInvoiceDiscountPct, 50) : null,
      freeMonthsCredit: firstFactonetPlan && !isNonBillablePkg ? 1 : 0,
    });

    // Plan pago contratado aceptando Términos + Habeas Data (Kiri, o el cambio
    // de plan de InOut): esa aceptación queda como la firma del cliente y el
    // contrato se activa de inmediato (activateIfClientSigned). La firma del
    // administrador de FactoNet es una contrafirma posterior.
    const firmadoPorAceptacion = !!clientSignature && !isNonBillablePkg;
    if (firmadoPorAceptacion) {
      contract.clientSignedAt = clientSignature!.at;
      contract.clientSignedBy = clientSignature!.by;
      contract.clientSignedByUserId = clientSignature!.userId;
      contract.clientSignedIp = clientSignature!.ip;
    }

    const savedContract = await this.contractRepository.save(contract);

    // Assign accountOwner role to the user
    const accountOwnerRole = await this.rolRepository.findOne({
      where: { strName: 'accountOwner' },
    });
    if (accountOwnerRole) {
      const existingRole = await this.userRoleRepository.findOne({
        where: { userId: user.id, roleId: accountOwnerRole.id },
      });
      if (!existingRole) {
        await this.userRoleRepository.save(
          this.userRoleRepository.create({
            userId: user.id,
            roleId: accountOwnerRole.id,
            contractId: savedContract.id,
            status: 'ACTIVE',
          }),
        );
      }
    }

    // Reload contract with user relation for downstream logic
    let fullContract = await this.contractRepository.findOne({
      where: { id: savedContract.id },
      relations: ['package', 'user'],
    });

    // FactoNet para un cliente que ya usa otra app de CycloNet: quien lo contrata
    // recibe el rol de empresa en este contrato (su contabilidad queda en el mismo
    // tenant). El acceso real depende de que el contrato esté activo.
    if (isFactonetPkg) {
      const empresaRole = await this.rolRepository.findOne({ where: { strName: 'empresaFactonet' } });
      const operatorId = operatorUserId || user.id;
      if (empresaRole) {
        const existing = await this.userRoleRepository.findOne({ where: { userId: operatorId, roleId: empresaRole.id, contractId: savedContract.id } });
        if (!existing) {
          await this.userRoleRepository.save(this.userRoleRepository.create({ userId: operatorId, roleId: empresaRole.id, contractId: savedContract.id, status: 'ACTIVE' }));
        }
      }
    }

    // Autoservicio: firmado por aceptación → el nuevo plan queda activo ya
    // (cancela el anterior y le pasa sus roles).
    let activated = false;
    if (firmadoPorAceptacion && this.contractService) {
      try {
        const full = await this.contractService.findOne(savedContract.id);
        const result = await this.contractService.activateIfClientSigned(full);
        activated = result.status === ContractStatus.ACTIVE;
        if (activated) fullContract = await this.contractRepository.findOne({ where: { id: savedContract.id }, relations: ['package', 'user'] });
      } catch (err) {
        this.logger.warn(`No se pudo activar el contrato ${contractCode}: ${err.message}`);
      }
    }

    this.logger.log(
      `New contract ${contractCode} created for user ${user.strUserName} upgrading to "${pkg.name}"`,
    );

    // Now apply the same post-upgrade logic (roles, signer, notifications)
    const isBillable = (pkg as any).isBillable !== false;
    const isKiriApp = (pkg as any).targetApplication === 'Kiri';

    // NOTE: Do NOT deactivate user in Authoriza — they may have other active roles
    // (e.g., adminFactonet, adminInout). The deactivation is handled ONLY in the
    // Kiri local database (isActive = false) by the Kiri backend.

    // Assign adminInvoices role & mark as Firmante (Kiri y Kotiza pagan en FactoNet)
    if (isBillable && (isKiriApp || (pkg as any).targetApplication === 'Kotiza') && fullContract) {
      await this.assignKiriPlusRolesAndSigner(fullContract);
    }

    // Notify adminFactonet
    this.notifyAdminFactonetUpgrade(fullContract!, pkg).catch(err =>
      this.logger.warn(`Failed to notify adminFactonet: ${err.message}`)
    );

    // InOut: con el cambio pedido, una prueba vencida vuelve a funcionar ya
    // (sin esperar a que caduque su caché de límites)
    if (String(pkg.targetApplication || '').toLowerCase() === 'inout') {
      const inoutApiUrl = process.env.INOUT_API_URL || 'http://localhost:3001';
      fetch(`${inoutApiUrl}/api/usage-status/invalidate-cache/${user.id}`, { method: 'POST' })
        .catch(() => this.logger.warn('Could not invalidate InOut cache'));
    }

    const message = activated
      ? `Plan cambiado a "${pkg.name}". Al aceptar los Términos y Condiciones y la autorización de tratamiento de datos firmaste el nuevo contrato, y tu nuevo plan ya está activo.`
      : isBillable
      ? `Solicitaste el cambio al plan "${pkg.name}". Se generó tu nuevo contrato: fírmalo en FactoNet (billing.cyclonet.com.co) y el nuevo plan se activa de inmediato. Mientras tanto sigues usando tu plan actual.`
      : `Plan cambiado a "${pkg.name}".`;

    return { success: true, message, contractCode, pendingActivation: isBillable && !activated };
  }

  private async executeUpgrade(contract: Contract, pkg: Package, packageId: string, billingCycle: 'monthly' | 'annual' = 'monthly', firstInvoiceDiscountPct = 0, clientSignature: ClientSignature | null = null) {
    const isBillable = (pkg as any).isBillable !== false;
    const isKiriApp = (pkg as any).targetApplication === 'Kiri';
    // Kotiza: quien paga un plan también necesita FactoNet (adminInvoices)
    const pagaEnFactonet = isKiriApp || (pkg as any).targetApplication === 'Kotiza';

    // For billable Kiri upgrades: keep old contract ACTIVE, create new PENDING contract
    // This allows the user to keep using the old plan while the new contract awaits signatures
    if (isBillable && isKiriApp) {
      const user = contract.user;
      const result = await this.createContractForUpgrade(user, pkg, packageId, billingCycle, firstInvoiceDiscountPct, clientSignature);
      return result;
    }

    // Lo mismo en las demás apps (InOut): si el contrato actual está ACTIVE, se
    // conserva hasta que el nuevo quede firmado por el cliente. Cambiarlo en
    // sitio a PENDING dejaba a la cuenta sin plan (InOut responde
    // CONTRACT_INACTIVE) mientras se firmaba. Al activarse el nuevo,
    // activateIfClientSigned cancela el anterior y le pasa sus roles.
    if (isBillable && contract.status === ContractStatus.ACTIVE) {
      await this.cancelUnsignedUpgrades(contract.user.id, pkg.targetApplication);
      return this.createContractForUpgrade(contract.user, pkg, packageId, billingCycle, firstInvoiceDiscountPct, clientSignature, contract);
    }

    // For non-billable or non-Kiri: update the EXISTING contract in place.
    // No facturable -> valor 0; facturable -> price anual.
    const previousPackage = contract.package;
    contract.package = { id: packageId } as any;
    contract.value = isBillable ? (pkg.price || 0) * 12 : 0;
    // Los planes que se toman por cuenta propia se cobran mes a mes
    if (contract.paymentPlan) { contract.paymentPlan = null; contract.mode = PaymentMode.MONTHLY; contract.payday = 1; }
    contract.startDate = new Date();
    contract.endDate = (() => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d; })();
    contract.status = isBillable ? ContractStatus.PENDING : ContractStatus.ACTIVE;
    contract.pdfUrl = null;
    contract.issuedAt = isBillable ? null : new Date();
    contract.signedAt = null;
    // Plan pago aceptado con Términos + datos: esa aceptación es la firma del
    // cliente (también cuando el contrato se cambia en sitio, p. ej. una prueba
    // vencida que pasa a un plan pago). Se activa abajo, como en un contrato nuevo.
    const firmadoPorAceptacion = isBillable && !!clientSignature && Number(pkg.price) > 0;
    contract.clientSignedAt = firmadoPorAceptacion ? clientSignature!.at : null;
    contract.clientSignedBy = firmadoPorAceptacion ? clientSignature!.by : null;
    contract.clientSignedByUserId = firmadoPorAceptacion ? clientSignature!.userId : null;
    contract.clientSignedIp = firmadoPorAceptacion ? clientSignature!.ip : null;

    await this.contractRepository.save(contract);
    await recordPlanChange(this.contractRepository.manager, contract.id, contract.user?.id, previousPackage, pkg);

    let activated = false;
    if (firmadoPorAceptacion && this.contractService) {
      try {
        const full = await this.contractService.findOne(contract.id);
        activated = (await this.contractService.activateIfClientSigned(full)).status === ContractStatus.ACTIVE;
      } catch (err) {
        this.logger.warn(`No se pudo activar el contrato ${contract.code}: ${err.message}`);
      }
    }

    // Log the plan upgrade
    await this.logsService.info(
      LogAction.CONTRACT_UPGRADED,
      `Contract ${contract.code} upgraded to package "${pkg.name}" (price: ${pkg.price})`,
      contract.user?.id,
      contract.id,
      { previousPackage: previousPackage?.name, newPackage: pkg.name, newPrice: pkg.price },
    );

    // Package upgrade: keep users active so they can sign the new contract.
    // Access restrictions are handled at the contract level (PENDING status),
    // not by deactivating user accounts in Authoriza.
    // The user may have other active roles (adminFactonet, adminInout) — deactivating
    // them here would break access to other apps. Kiri handles its own isActive locally.

    if (isBillable) {
      this.logger.log(
        `Contract ${contract.code} upgraded to billable package "${pkg.name}". User remains active in Authoriza.`,
      );
    }

    // Invalidate InOut cache
    try {
      const inoutApiUrl = process.env.INOUT_API_URL || 'http://localhost:3001';
      await fetch(`${inoutApiUrl}/api/usage-status/invalidate-cache/${contract.user?.id || ''}`, { method: 'POST' });
    } catch (e) {
      this.logger.warn('Could not invalidate InOut cache');
    }

    // ─── KIRI PLUS Integration: Assign adminInvoices role & mark as Firmante ───
    // When upgrading to a billable Kiri package, the user needs:
    // 1. The adminInvoices role to access FactoNet for self-service invoicing
    // 2. The isAuthorizedSigner flag to sign their own contract
    if (isBillable && pagaEnFactonet) {
      await this.assignKiriPlusRolesAndSigner(contract);
    }

    const message = activated
      ? `Plan cambiado a "${pkg.name}". Al aceptar los Términos y Condiciones y la autorización de tratamiento de datos firmaste el nuevo contrato, y tu nuevo plan ya está activo.`
      : isBillable && isKiriApp
      ? `Plan cambiado a "${pkg.name}". Se generó un contrato pendiente de firma. Primero lo firmará el administrador de CycloNet; cuando lo haga, recibirás un correo con el enlace para revisarlo y firmarlo tú en FactoNet (billing.cyclonet.com.co). Puedes seguir usando tu plan actual mientras tanto; al firmar ambas partes, tu nuevo plan se activará automáticamente.`
      : isBillable
        ? `Plan cambiado a "${pkg.name}". Tu contrato será activado por un administrador. Se te ha asignado acceso a FactoNet para gestionar tu facturación.`
        : `Plan cambiado a "${pkg.name}" exitosamente.`;

    // Notify adminFactonet about the plan upgrade
    this.notifyAdminFactonetUpgrade(contract, pkg).catch(err =>
      this.logger.warn(`Failed to notify adminFactonet about upgrade: ${err.message}`)
    );

    return { success: true, message };
  }

  /**
   * Assigns the adminInvoices role from FactoNet to the Kiri user so they can
   * log in to FactoNet and manage their invoices. Also marks the user as
   * an authorized signer (Firmante) so they can sign their contract.
   */
  private async assignKiriPlusRolesAndSigner(contract: Contract): Promise<void> {
    const userId = contract.user?.id;
    if (!userId) return;

    try {
      // 1. Find the adminInvoices role
      const adminInvoicesRole = await this.rolRepository.findOne({
        where: { strName: 'adminInvoices' },
      });

      if (adminInvoicesRole) {
        // Check if role is already assigned
        const existingRole = await this.userRoleRepository.findOne({
          where: {
            userId,
            roleId: adminInvoicesRole.id,
            contractId: contract.id,
          },
        });

        if (!existingRole) {
          const newUserRole = this.userRoleRepository.create({
            userId,
            roleId: adminInvoicesRole.id,
            contractId: contract.id,
            status: 'ACTIVE',
          });
          await this.userRoleRepository.save(newUserRole);
          this.logger.log(`Assigned adminInvoices role to user ${userId} for contract ${contract.code}`);
        }
      } else {
        this.logger.warn('Role adminInvoices not found. Cannot assign FactoNet access.');
      }

      // 2. Mark user as authorized signer (Firmante)
      const user = await this.userRepository.findOne({ where: { id: userId } });
      if (user && !user.isAuthorizedSigner) {
        user.isAuthorizedSigner = true;
        await this.userRepository.save(user);
        this.logger.log(`User ${userId} marked as authorized signer (Firmante) for Kiri PLUS upgrade`);
      }
    } catch (error) {
      this.logger.error(`Error assigning Kiri PLUS roles/signer for user ${userId}: ${error.message}`);
    }
  }

  private async notifyAdminFreeContractActivated(contract: Contract): Promise<void> {
    // Solo quienes tienen el rol adminFactonet (antes también todos sus dependientes, con cualquier rol)
    const uniqueRecipients = await this.adminFactonetEmails();
    if (uniqueRecipients.length === 0) return;

    const factonetUrl = process.env.FACTONET_LOGIN_URL || 'http://localhost:4202/login';
    const year = new Date().getFullYear().toString();

    // Load user with relations
    const user = await this.userRepository.findOne({
      where: { id: contract.user?.id },
      relations: ['basicData', 'basicData.legalEntityData', 'basicData.naturalPersonData'],
    });
    const customerName = user?.basicData?.legalEntityData?.businessName
      || (user?.basicData?.naturalPersonData ? `${user.basicData.naturalPersonData.firstName} ${user.basicData.naturalPersonData.firstSurname}` : user?.strUserName || 'N/A');

    for (const email of uniqueRecipients) {
      try {
        await this.notificationsService.sendByTemplate('FREE_CONTRACT_ACTIVATED', email, {
          customerName,
          customerEmail: user?.strUserName || 'N/A',
          documentNumber: user?.basicData?.documentNumber || 'N/A',
          packageName: contract.package?.name || 'N/A',
          contractCode: contract.code,
          startDate: contract.startDate ? new Date(contract.startDate).toLocaleDateString('es-CO') : 'N/A',
          endDate: contract.endDate ? new Date(contract.endDate).toLocaleDateString('es-CO') : 'Indefinido',
          factonetUrl,
          year,
        });
      } catch (err) {
        this.logger.warn(`Failed to notify admin ${email} about free contract: ${err.message}`);
      }
    }
    this.logger.log(`Notified ${uniqueRecipients.length} adminFactonet user(s) about free contract activation ${contract.code}`);
  }

  private async notifyAdminFactonetUpgrade(contract: Contract, pkg: Package): Promise<void> {
    // Solo quienes tienen el rol adminFactonet (antes también todos sus dependientes, con cualquier rol)
    const uniqueRecipients = await this.adminFactonetEmails();
    if (uniqueRecipients.length === 0) return;

    const factonetUrl = process.env.FACTONET_LOGIN_URL || 'http://localhost:4202/login';
    const year = new Date().getFullYear().toString();

    // Load user with relations for customer name
    const user = await this.userRepository.findOne({
      where: { id: contract.user?.id },
      relations: ['basicData', 'basicData.legalEntityData', 'basicData.naturalPersonData'],
    });
    const customerName = user?.basicData?.legalEntityData?.businessName
      || (user?.basicData?.naturalPersonData ? `${user.basicData.naturalPersonData.firstName} ${user.basicData.naturalPersonData.firstSurname}` : user?.strUserName || 'N/A');
    const monthlyValue = `$${Number(pkg.price || 0).toLocaleString('es-CO')}`;

    for (const email of uniqueRecipients) {
      try {
        await this.notificationsService.sendByTemplate('NEW_CONTRACT_ADMIN', email, {
          customerName,
          customerEmail: user?.strUserName || 'N/A',
          documentNumber: user?.basicData?.documentNumber || 'N/A',
          packageName: pkg.name || 'N/A',
          monthlyValue,
          contractCode: contract.code,
          mode: contract.mode || 'MONTHLY',
          startDate: contract.startDate ? new Date(contract.startDate).toLocaleDateString('es-CO') : 'N/A',
          endDate: contract.endDate ? new Date(contract.endDate).toLocaleDateString('es-CO') : 'Indefinido',
          status: 'PENDING',
          factonetUrl,
          year,
        });
      } catch (err) {
        this.logger.warn(`Failed to notify admin ${email}: ${err.message}`);
      }
    }
    this.logger.log(`Notified ${uniqueRecipients.length} adminFactonet user(s) about contract upgrade ${contract.code}`);
  }

  /** Correos de los usuarios con el rol adminFactonet activo: los que gestionan contratos en FactoNet. */
  private async adminFactonetEmails(): Promise<string[]> {
    const admins = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin('user_roles', 'ur', 'ur."userId" = user.id')
      .innerJoin('rol', 'r', 'r.id = ur."roleId"')
      .where('r."strName" = :roleName', { roleName: 'adminFactonet' })
      .andWhere('ur.status = :status', { status: 'ACTIVE' })
      .getMany();
    return [...new Set(admins.map((a) => a.strUserName).filter(Boolean))];
  }

  private async notifyAdminFactonetUsers(contract: any, dto: SelfRegisterDto, pkg: Package): Promise<void> {
    // Find all adminFactonet users
    const adminUsers = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin('user_roles', 'ur', 'ur."userId" = user.id')
      .innerJoin('rol', 'r', 'r.id = ur."roleId"')
      .where('r."strName" = :roleName', { roleName: 'adminFactonet' })
      .andWhere('ur.status = :status', { status: 'ACTIVE' })
      .getMany();

    if (adminUsers.length === 0) return;

    const factonetUrl = process.env.FACTONET_LOGIN_URL || 'https://billing.cyclonet.com.co/login';
    const year = new Date().getFullYear().toString();
    const customerName = dto.principal.businessName || `${dto.principal.firstName || ''} ${dto.principal.firstSurname || ''}`.trim();
    const monthlyValue = `$${Number(pkg.price || 0).toLocaleString('es-CO')}`;

    for (const admin of adminUsers) {
      try {
        await this.notificationsService.sendByTemplate('NEW_CONTRACT_ADMIN', admin.strUserName, {
          customerName: customerName || 'N/A',
          customerEmail: dto.principal.email,
          documentNumber: dto.principal.documentNumber || 'N/A',
          packageName: pkg.name || 'N/A',
          monthlyValue,
          contractCode: contract.code,
          mode: 'MONTHLY',
          startDate: contract.startDate ? new Date(contract.startDate).toLocaleDateString('es-CO') : 'N/A',
          endDate: contract.endDate ? new Date(contract.endDate).toLocaleDateString('es-CO') : 'Indefinido',
          status: 'PENDING',
          factonetUrl,
          year,
        });
      } catch (err) {
        this.logger.warn(`Failed to notify admin ${admin.strUserName}: ${err.message}`);
      }
    }

    this.logger.log(`Notified ${adminUsers.length} adminFactonet user(s) about new contract ${contract.code}`);
  }

  /**
   * Checks if an email already exists as a registered user.
   * Used by the landing page to determine if the user should register or upgrade.
   */
  async checkEmailExists(email: string) {
    if (!email) return { exists: false };
    const user = await this.userRepository.findOne({
      where: { strUserName: email },
    });
    return { exists: !!user };
  }

  /**
   * Ensures a Kiri user exists in Authoriza. If not found, creates a minimal user
   * with the provided email and password. This is needed for Kiri FREE users who
   * registered only in the Kiri app and now want to upgrade to PLUS.
   */
  async ensureKiriUser(email: string, password: string, nombre?: string) {
    const existing = await this.userRepository.findOne({
      where: { strUserName: email },
    });

    if (existing) {
      // La cuenta de CycloNet es compartida por todas las apps: NUNCA se
      // sobrescribe su contraseña con la de Kiri (eso cambiaba en silencio la
      // clave de Authoriza/InOut/Shotra). Solo se continúa si coincide.
      const samePassword = await bcrypt.compare(password || '', existing.strPassword || '');
      if (!samePassword) {
        throw new ConflictException({
          code: 'PASSWORD_MISMATCH',
          message: 'Ya tienes una cuenta CycloNet con este correo y otra contraseña. Usa la contraseña de tu cuenta CycloNet (o recupérala) para mejorar tu plan.',
        });
      }
      existing.isVerified = true;
      existing.strStatus = 'ACTIVE';
      existing.isAuthorizedSigner = true;
      await this.userRepository.save(existing);
      return { success: true, message: 'User already exists.', userId: existing.id };
    }

    // Create new user in Authoriza
    const hashedPassword = await bcrypt.hash(password, 10);
    const code = await this.entityCodeService.generateCode('User');

    const newUser = this.userRepository.create({
      strUserName: email,
      strPassword: hashedPassword,
      code,
      strStatus: 'ACTIVE',
      isVerified: true,
      mustChangePassword: false,
      lastPasswordChange: new Date(),
      isAuthorizedSigner: true,
    });
    const savedUser = await this.userRepository.save(newUser);

    // Create BasicData for the user (natural person)
    const basicData = this.basicDataRepository.create({
      strPersonType: 'N',
      strStatus: 'ACTIVE',
      user: savedUser,
    });
    const savedBasicData = await this.basicDataRepository.save(basicData);

    // Create NaturalPersonData with the name from Kiri
    if (nombre) {
      const nameParts = nombre.trim().split(' ');
      const firstName = nameParts[0] || '';
      const firstSurname = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';
      const secondName = nameParts.length > 2 ? nameParts[1] : '';

      const naturalPersonData = this.userRepository.manager.create(NaturalPersonData, {
        firstName,
        secondName,
        firstSurname,
        secondSurname: '',
        basicData: savedBasicData,
      });
      await this.userRepository.manager.save(naturalPersonData);
    }

    savedUser.basicData = savedBasicData;
    await this.userRepository.save(savedUser);

    this.logger.log(`Kiri user ${email} created in Authoriza for plan upgrade`);
    return { success: true, message: 'User created.', userId: savedUser.id };
  }

  /**
   * Registers a Kiri user in Authoriza with email verification.
   * Creates the user as UNCONFIRMED and sends a Kiri-branded verification email.
   * Returns whether verification is required.
   */
  async registerKiriUser(data: {
    email: string;
    password: string;
    firstName: string;
    secondName?: string;
    firstSurname: string;
    secondSurname?: string;
    documentType?: string;
    documentNumber?: string;
    phone?: string;
    birthdate?: string;
    gender?: string;
    civilStatus?: string;
  } & ConsentInput, meta: RequestMeta = {}) {
    // Términos de Kiri + autorización de tratamiento de datos: obligatorios
    this.consentsService.assertAccepted(data);
    const recordKiriConsents = (userId: string) => this.consentsService.record({
      userId, email: data.email, tenantId: null, application: 'Kiri', source: 'KIRI_REGISTER', consents: data, meta,
    });

    const existing = await this.userRepository.findOne({
      where: { strUserName: data.email },
    });
    if (existing) {
      // Ya existe (posiblemente por otra app del ecosistema). La cuenta CycloNet
      // es compartida: solo quien conoce SU contraseña puede habilitarla en Kiri.
      // Sin esta comprobación, cualquiera podía registrarse en Kiri con un correo
      // ajeno y otra contraseña y quedar con acceso a esa cuenta.
      const samePassword = await bcrypt.compare(data.password || '', existing.strPassword || '');
      if (!samePassword) {
        throw new ConflictException({
          code: 'PASSWORD_MISMATCH',
          message: 'Ya tienes una cuenta CycloNet con este correo. Regístrate con la contraseña de esa cuenta (o recupérala).',
        });
      }
      await recordKiriConsents(existing.id);
      // Si ya está verificado, creamos directamente el contrato KIRI FREE
      // (idempotente) para habilitar el acceso a Kiri sin re-verificar.
      if (existing.isVerified) {
        await this.ensureKiriContractAndRoles(existing.id);
        return {
          success: true,
          message: 'Tu cuenta ya está verificada. Se habilitó el acceso a Kiri.',
          alreadyExists: true,
          verificationRequired: false,
          userId: existing.id,
        };
      }
      return { success: true, message: 'Usuario ya existe en Authoriza.', alreadyExists: true, userId: existing.id };
    }

    const hashedPassword = await bcrypt.hash(data.password, 10);
    const code = await this.entityCodeService.generateCode('User');
    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
    const verificationExpires = new Date();
    verificationExpires.setHours(verificationExpires.getHours() + 24);

    const result = await this.dataSource.transaction(async (manager) => {
      // Create user UNCONFIRMED
      const newUser = manager.create(User, {
        strUserName: data.email,
        strPassword: hashedPassword,
        code,
        strStatus: 'UNCONFIRMED',
        isVerified: false,
        mustChangePassword: false,
        lastPasswordChange: new Date(),
        verificationCode,
        verificationExpires,
      });
      const savedUser = await manager.save(newUser);

      // Resolve document type
      const docType = await this.documentTypeRepository.findOne({
        where: { documentType: data.documentType || 'CC' },
      });

      // Create BasicData
      const basicData = manager.create(BasicData, {
        strPersonType: 'N' as const,
        strStatus: 'ACTIVE',
        documentTypeId: docType?.id || null,
        // Sin documento va null: '' chocaría con UQ_basic_data_document desde el segundo registro
        documentNumber: data.documentNumber?.trim() || null,
        user: savedUser,
      });
      const savedBasicData = await manager.save(basicData);

      savedUser.basicData = savedBasicData;
      await manager.save(savedUser);

      // Create NaturalPersonData
      const naturalData = manager.create(NaturalPersonData, {
        firstName: data.firstName,
        secondName: data.secondName || null,
        firstSurname: data.firstSurname,
        secondSurname: data.secondSurname || null,
        birthDate: data.birthdate ? new Date(data.birthdate) : null,
        sex: data.gender || null,
        maritalStatus: data.civilStatus || null,
        phone: data.phone || null,
        basicData: savedBasicData,
      });
      await manager.save(naturalData);

      return savedUser;
    });

    // Send Kiri-branded verification email
    try {
      const apiBaseUrl = process.env.VERIFICATION_BASE_URL || process.env.BACKEND_URL || 'http://localhost:3000/api';
      const verificationUrl = `${apiBaseUrl}/auth/verify-kiri?email=${encodeURIComponent(data.email)}&code=${verificationCode}`;
      const year = new Date().getFullYear().toString();
      await this.notificationsService.sendByTemplate('KIRI_VERIFICATION', data.email, {
        customerName: data.firstName,
        verificationUrl,
        year,
      });
    } catch (err) {
      this.logger.warn(`Failed to send Kiri verification email: ${err.message}`);
    }

    await recordKiriConsents(result.id);

    return {
      success: true,
      message: 'Registro exitoso. Revisa tu correo para verificar tu cuenta.',
      verificationRequired: true,
      userId: result.id,
    };
  }

  /**
   * Aceptación de una nueva versión de los documentos por un usuario que ya
   * existe (p. ej. cuentas de Kiri creadas antes de que se exigieran, o cuando
   * cambia el texto). Solo servidor-a-servidor (InternalKeyGuard).
   */
  async recordAppConsents(data: { email: string; application?: string; source?: string } & ConsentInput, meta: RequestMeta = {}) {
    this.consentsService.assertAccepted(data);
    const application = ['Kiri', 'Shotra', 'Inout'].includes(data.application || '') ? data.application! : 'Kiri';
    const user = await this.userRepository.findOne({ where: { strUserName: data.email } });
    if (!user) throw new BadRequestException('Usuario no encontrado.');
    await this.consentsService.record({
      userId: user.id, email: user.strUserName, tenantId: null, application,
      source: (data.source || `${application.toUpperCase()}_ACCEPT`).slice(0, 40), consents: data, meta,
    });
    return { success: true };
  }

  /**
   * Verifies a Kiri user's email. Activates the user in Authoriza and notifies Kiri.
   */
  async verifyKiriUser(email: string, code: string) {
    const user = await this.userRepository.findOne({ where: { strUserName: email } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.isVerified) {
      return { success: true, message: 'Email ya verificado.', alreadyVerified: true };
    }
    if (user.verificationCode !== code) {
      throw new BadRequestException('Código de verificación inválido.');
    }
    if (user.verificationExpires && new Date() > user.verificationExpires) {
      throw new BadRequestException('El código ha expirado. Solicita uno nuevo.');
    }

    user.isVerified = true;
    user.verificationCode = null;
    user.verificationExpires = null;
    user.strStatus = 'ACTIVE';
    await this.userRepository.save(user);

    // Crear (idempotente) el contrato KIRI FREE + rol userKiri. Sin esto, el
    // login a Kiri falla porque el usuario no tiene un contrato de un plan Kiri.
    await this.ensureKiriContractAndRoles(user.id);

    // Notify Kiri to activate the local user
    try {
      const kiriApiUrl = process.env.KIRI_API_URL || 'http://localhost:4000';
      await fetch(`${kiriApiUrl}/api/plan/activate-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-key': process.env.INTERNAL_API_KEY || '' },
        body: JSON.stringify({ email }),
      });
    } catch (err) {
      this.logger.warn(`Failed to notify Kiri about verification: ${err.message}`);
    }

    return { success: true, message: '¡Cuenta verificada! Ya puedes acceder a Kiri Finance.' };
  }

  /**
   * Crea el contrato KIRI FREE (si el usuario aún no tiene uno de un paquete de
   * Kiri) y asigna el rol userKiri desde configuration_package. NO asigna
   * adminInvoices porque el plan FREE de Kiri no es facturable. NO toca
   * contratos ni roles de otras aplicaciones. Idempotente.
   */
  private async ensureKiriContractAndRoles(userId: string) {
    const freePkg = await this.packageRepository.findOne({
      where: { name: 'KIRI FREE' },
    });
    if (!freePkg) {
      this.logger.warn('Paquete KIRI FREE no encontrado; no se puede crear el contrato de Kiri.');
      return;
    }

    await this.dataSource.transaction(async (manager) => {
      // ¿Ya tiene un contrato para un paquete de Kiri? (evitar duplicados)
      const existingKiriContract = await manager
        .createQueryBuilder(Contract, 'c')
        .innerJoin('c.package', 'p')
        .where('c."userId" = :userId', { userId })
        .andWhere('p."targetApplication" = :app', { app: 'Kiri' })
        .getOne();

      let contractId: string;

      if (existingKiriContract) {
        contractId = existingKiriContract.id;
        if (existingKiriContract.status !== ContractStatus.ACTIVE) {
          existingKiriContract.status = ContractStatus.ACTIVE;
          await manager.save(existingKiriContract);
        }
      } else {
        const contractCode = await this.entityCodeService.generateCode('Contract');
        const userForPrefix = await manager.findOne(User, {
          where: { id: userId },
          relations: ['basicData', 'basicData.naturalPersonData'],
        });
        const nameForPrefix =
          userForPrefix?.basicData?.naturalPersonData?.firstName ||
          userForPrefix?.strUserName?.split('@')[0] ||
          'KIRI';
        const codePrefix = await this.generateUniqueCodePrefix(nameForPrefix, manager);

        const contract = manager.create(Contract, {
          code: contractCode,
          user: { id: userId } as any,
          package: { id: freePkg.id } as any,
          value: 0,
          mode: PaymentMode.MONTHLY,
          payday: 1,
          startDate: new Date(),
          // KIRI FREE es no facturable -> se activa directamente
          status: ContractStatus.ACTIVE,
          issuedAt: new Date(),
          codePrefix,
          businessSector: 'personal',
        });
        const savedContract = await manager.save(contract);
        contractId = savedContract.id;
      }

      // Asignar roles del paquete (userKiri) desde configuration_package
      const packageConfigs = await manager.query(
        `SELECT cp."rolId" FROM configuration_package cp WHERE cp."packageId" = $1`,
        [freePkg.id],
      );
      for (const config of packageConfigs) {
        const existingRole = await manager.query(
          `SELECT id FROM user_roles WHERE "userId" = $1 AND "roleId" = $2 AND "contractId" = $3`,
          [userId, config.rolId, contractId],
        );
        if (!existingRole || existingRole.length === 0) {
          await manager.query(
            `INSERT INTO user_roles (id, "userId", "roleId", "contractId", status) VALUES (gen_random_uuid(), $1, $2, $3, 'ACTIVE')`,
            [userId, config.rolId, contractId],
          );
        }
      }

      // Asegurar que el usuario quede ACTIVE
      await manager.update(User, { id: userId }, { strStatus: 'ACTIVE' });
    });

    this.logger.log(`Contrato KIRI FREE + rol userKiri asignados a usuario ${userId}`);
  }

  /**
   * Registra un usuario de una app de acceso base (Shotra, Magenta, Kotiza) con
   * verificación por email. Un solo usuario (persona natural). Idempotente por
   * email: si ya existe (por otra aplicación del ecosistema) NO lo recrea y el
   * acceso a la app se habilita con su contraseña (o al verificar).
   */
  registerShotraUser(data: AppRegistrationInput & ConsentInput, meta: RequestMeta = {}) {
    return this.registerBaseAppUser('Shotra', data, meta);
  }

  registerMagentaUser(data: AppRegistrationInput & ConsentInput, meta: RequestMeta = {}) {
    return this.registerBaseAppUser('Magenta', data, meta);
  }

  verifyShotraUser(email: string, code: string) {
    return this.verifyBaseAppUser('Shotra', email, code);
  }

  verifyMagentaUser(email: string, code: string) {
    return this.verifyBaseAppUser('Magenta', email, code);
  }

  activateShotraForExistingUser(data: { email: string; password: string } & ConsentInput, meta: RequestMeta = {}) {
    return this.activateBaseAppForExistingUser('Shotra', data, meta);
  }

  activateMagentaForExistingUser(data: { email: string; password: string } & ConsentInput, meta: RequestMeta = {}) {
    return this.activateBaseAppForExistingUser('Magenta', data, meta);
  }

  registerKotizaUser(data: AppRegistrationInput & ConsentInput, meta: RequestMeta = {}) {
    return this.registerBaseAppUser('Kotiza', data, meta);
  }

  verifyKotizaUser(email: string, code: string) {
    return this.verifyBaseAppUser('Kotiza', email, code);
  }

  activateKotizaForExistingUser(data: { email: string; password: string } & ConsentInput, meta: RequestMeta = {}) {
    return this.activateBaseAppForExistingUser('Kotiza', data, meta);
  }

  private async registerBaseAppUser(app: BaseApp, data: AppRegistrationInput & ConsentInput, meta: RequestMeta) {
    const cfg = BASE_APPS[app];
    const t = cfg.text;
    if (!data.email || !data.password || !data.firstName || !data.firstSurname || !data.phone) {
      throw new BadRequestException(t.required);
    }
    // Términos de la app + autorización de datos de CycloNet: obligatorios
    this.consentsService.assertAccepted(data);
    // Solo mayores de edad (la autorización de un menor requiere a su representante)
    if (data.birthdate && this.ageFrom(data.birthdate) < 18) {
      throw new BadRequestException(t.underage);
    }
    const recordConsents = (userId: string) => this.consentsService.record({
      userId, email: data.email, tenantId: null, application: app, source: cfg.registerSource, consents: data, meta,
    });

    const existing = await this.userRepository.findOne({
      where: { strUserName: data.email },
      relations: ['basicData'],
    });

    // Usuario ya existe (posiblemente por otra app). No lo recreamos.
    if (existing) {
      // Solo el dueño de la cuenta puede activarle la app (y aceptar los
      // términos en su nombre): antes bastaba conocer el correo.
      const passwordOk = !!existing.strPassword && (await bcrypt.compare(data.password, existing.strPassword));
      if (!passwordOk) {
        throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: t.accountExists });
      }
      if (!existing.isVerified) {
        const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
        const verificationExpires = new Date();
        verificationExpires.setHours(verificationExpires.getHours() + 24);
        existing.verificationCode = verificationCode;
        existing.verificationExpires = verificationExpires;
        await this.userRepository.save(existing);
        await recordConsents(existing.id);
        await this.sendBaseAppVerificationEmail(app, data.email, data.firstName, verificationCode);
        return {
          success: true,
          message: t.pendingResent,
          verificationRequired: true,
          alreadyExists: true,
          userId: existing.id,
        };
      }
      // Ya verificado: se habilita el acceso directamente (idempotente).
      this.assertAccountActive(existing, app);
      await this.assertBaseAppNotBlocked(app, existing.id);
      await recordConsents(existing.id);
      await this.ensureBaseAppAccess(app, existing.id);
      return {
        success: true,
        message: t.enabledExisting,
        verificationRequired: false,
        alreadyExists: true,
        userId: existing.id,
      };
    }

    // Validar unicidad de documento (si viene)
    const docType = await this.documentTypeRepository.findOne({
      where: { documentType: data.documentType || 'CC' },
    });
    if (data.documentNumber && docType) {
      const existingDoc = await this.basicDataRepository.findOne({
        where: { documentTypeId: docType.id, documentNumber: data.documentNumber },
        relations: ['user'],
      });
      if (existingDoc) {
        throw new ConflictException(t.documentTaken(data.documentType || 'CC', data.documentNumber));
      }
    }

    const hashedPassword = await bcrypt.hash(data.password, 10);
    const code = await this.entityCodeService.generateCode('User');
    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
    const verificationExpires = new Date();
    verificationExpires.setHours(verificationExpires.getHours() + 24);

    const result = await this.dataSource.transaction(async (manager) => {
      const newUser = manager.create(User, {
        strUserName: data.email,
        strPassword: hashedPassword,
        code,
        strStatus: 'UNCONFIRMED',
        isVerified: false,
        // Persona individual: puede operar sola (sin dependientes)
        isAuthorizedSigner: true,
        mustChangePassword: false,
        lastPasswordChange: new Date(),
        verificationCode,
        verificationExpires,
      });
      const savedUser = await manager.save(newUser);

      const basicData = manager.create(BasicData, {
        strPersonType: 'N' as const,
        strStatus: 'ACTIVE',
        documentTypeId: docType?.id || null,
        // Sin documento va null: '' chocaría con UQ_basic_data_document desde el segundo registro
        documentNumber: data.documentNumber?.trim() || null,
        user: savedUser,
      });
      const savedBasicData = await manager.save(basicData);

      savedUser.basicData = savedBasicData;
      await manager.save(savedUser);

      const naturalData = manager.create(NaturalPersonData, {
        firstName: data.firstName,
        secondName: data.secondName || null,
        firstSurname: data.firstSurname,
        secondSurname: data.secondSurname || null,
        birthDate: data.birthdate ? new Date(data.birthdate) : null,
        sex: data.gender || null,
        maritalStatus: data.civilStatus || null,
        phone: data.phone || null,
        basicData: savedBasicData,
      });
      await manager.save(naturalData);

      return savedUser;
    });

    await recordConsents(result.id);
    await this.sendBaseAppVerificationEmail(app, data.email, data.firstName, verificationCode);

    return {
      success: true,
      message: t.registered,
      verificationRequired: true,
      userId: result.id,
    };
  }

  /** Edad cumplida a hoy para una fecha AAAA-MM-DD (NaN si es inválida). */
  private ageFrom(birthdate: string): number {
    const b = new Date(`${birthdate}T00:00:00`);
    if (isNaN(b.getTime())) return NaN;
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age;
  }

  /** Envía el correo de verificación con la marca de la app. */
  private async sendBaseAppVerificationEmail(app: BaseApp, email: string, firstName: string, verificationCode: string) {
    const cfg = BASE_APPS[app];
    try {
      const apiBaseUrl = process.env.VERIFICATION_BASE_URL || process.env.BACKEND_URL || 'http://localhost:3000/api';
      const verificationUrl = `${apiBaseUrl}/auth/${cfg.verifyPath}?email=${encodeURIComponent(email)}&code=${verificationCode}`;
      const year = new Date().getFullYear().toString();
      await this.notificationsService.sendByTemplate(cfg.verificationTemplate, email, {
        customerName: firstName,
        verificationUrl,
        year,
      });
    } catch (err) {
      this.logger.warn(`Failed to send ${app} verification email: ${(err as Error).message}`);
    }
  }

  /** Verifica el email del usuario: lo activa y le da el acceso base a la app. */
  private async verifyBaseAppUser(app: BaseApp, email: string, code: string) {
    const t = BASE_APPS[app].text;
    const user = await this.userRepository.findOne({ where: { strUserName: email } });
    if (!user) throw new NotFoundException(t.userNotFound);

    if (!user.isVerified) {
      if (user.verificationCode !== code) {
        throw new BadRequestException(t.badCode);
      }
      if (user.verificationExpires && new Date() > user.verificationExpires) {
        throw new BadRequestException(t.expiredCode);
      }
      user.isVerified = true;
      user.verificationCode = null;
      user.verificationExpires = null;
      user.strStatus = 'ACTIVE';
      await this.userRepository.save(user);
    }

    const result = await this.ensureBaseAppAccess(app, user.id);
    if (result === 'blocked') {
      return { success: true, message: t.verifiedButBlocked };
    }
    return { success: true, message: t.verified };
  }

  /**
   * Activa la app en una cuenta CycloNet que ya existe (la persona usa otra
   * app del ecosistema). La app lo ofrece cuando el login responde "sin
   * acceso": se vuelven a validar correo y contraseña y se registran los
   * términos + la autorización de datos. No reactiva un acceso suspendido.
   */
  private async activateBaseAppForExistingUser(
    app: BaseApp,
    data: { email: string; password: string } & ConsentInput,
    meta: RequestMeta,
  ) {
    const cfg = BASE_APPS[app];
    const t = cfg.text;
    if (!data?.email || !data?.password) {
      throw new BadRequestException(t.credentialsRequired);
    }
    this.consentsService.assertAccepted(data);

    const user = await this.userRepository.findOne({
      where: { strUserName: data.email },
      relations: ['basicData', 'basicData.naturalPersonData'],
    });
    // Mismo mensaje para correo inexistente y contraseña errada (no revela cuentas)
    const passwordOk = !!user?.strPassword && (await bcrypt.compare(data.password, user.strPassword));
    if (!user || !passwordOk) {
      throw new UnauthorizedException(t.badCredentials);
    }
    this.assertAccountActive(user, app);
    await this.assertBaseAppNotBlocked(app, user.id);

    const recordConsents = () => this.consentsService.record({
      userId: user.id, email: data.email, tenantId: null, application: app, source: cfg.activateSource, consents: data, meta,
    });

    // Sin verificar (p. ej. una cuenta creada por un administrador o un
    // enlace que venció): se manda un enlace nuevo. Antes solo se respondía
    // "verifica tu correo" y la persona quedaba sin forma de recibirlo.
    // El acceso a la app lo da la verificación (verifyBaseAppUser).
    // Responde 400 con código (no 200): Shotra y Magenta ingresan apenas la
    // activación sale bien, y así muestran el aviso en vez de un error de ingreso.
    if (!user.isVerified) {
      const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
      const verificationExpires = new Date();
      verificationExpires.setHours(verificationExpires.getHours() + 24);
      user.verificationCode = verificationCode;
      user.verificationExpires = verificationExpires;
      await this.userRepository.save(user);
      await recordConsents();
      const firstName = user.basicData?.naturalPersonData?.firstName || '';
      await this.sendBaseAppVerificationEmail(app, user.strUserName, firstName, verificationCode);
      throw new BadRequestException({ code: 'VERIFICATION_RESENT', message: t.verificationResent });
    }

    await recordConsents();
    await this.ensureBaseAppAccess(app, user.id);
    return { success: true, message: t.activated };
  }

  /** Cuenta CycloNet desactivada o eliminada: no se le activa la app (ni se reactiva). */
  private assertAccountActive(user: User, app: BaseApp = 'Shotra'): void {
    const status = String(user.strStatus || '').toUpperCase();
    if (status === 'INACTIVE' || status === 'DELETED') {
      throw new ForbiddenException(BASE_APPS[app].text.accountInactive);
    }
  }

  /** Un administrador suspendió el acceso a la app: no se reactiva desde el registro ni la activación. */
  private async assertBaseAppNotBlocked(app: BaseApp, userId: string): Promise<void> {
    if ((await this.baseAppAccessState(app, userId)) === 'blocked') {
      throw new ForbiddenException(BASE_APPS[app].text.blocked);
    }
  }

  /**
   * Estado del acceso de un usuario a la app:
   * - 'active': contrato de uso ACTIVO con el rol de la app activo.
   * - 'blocked': contrato de uso suspendido o cancelado (impago), o un
   *   administrador desactivó el rol. Sin contrato de uso aún: rol base
   *   antiguo desactivado o contrato SHOTRA FREE antiguo no activo.
   * - 'none': todavía no tiene acceso (o le falta ligar el rol).
   * Un contrato SHOTRA PRO cancelado NO bloquea.
   */
  private async baseAppAccessState(app: BaseApp, userId: string): Promise<'none' | 'active' | 'blocked'> {
    return (await usageAccessState(this.dataSource, app, userId)).state;
  }

  /**
   * Acceso a la app por su contrato de uso (ver usage-contracts.ts): crea el
   * contrato si no existe, liga a él el rol de la app y asegura adminInvoices
   * (sin contrato, para pagar en FactoNet). No reactiva un contrato suspendido
   * o cancelado ni un rol desactivado. NO toca otras aplicaciones. Idempotente.
   */
  private async ensureBaseAppAccess(app: BaseApp, userId: string): Promise<'ok' | 'blocked'> {
    const cfg = BASE_APPS[app];
    const { state, contract } = await usageAccessState(this.dataSource, app, userId);
    if (state === 'blocked') return 'blocked';

    const code = contract ? null : await this.entityCodeService.generateCode('Contract');
    await this.dataSource.transaction(async (manager) => {
      let usage = contract ?? (await findUsageContract(manager, app, userId));
      if (!usage) usage = await createUsageContract(manager, app, userId, code!);
      if (usage.status === 'PENDING') {
        await manager.query(`UPDATE contract SET status = 'ACTIVE' WHERE id = $1 AND status = 'PENDING'`, [usage.id]);
      }
      await linkUsageRoles(manager, app, userId, usage.id);

      // Una cuenta recién confirmada pasa a ACTIVE. Antes se forzaba ACTIVE sin
      // mirar: reactivaba cuentas desactivadas por un administrador.
      await manager.query(
        `UPDATE "user" SET "strStatus" = 'ACTIVE' WHERE id = $1 AND "strStatus" IN ('UNCONFIRMED', 'CONFIRMED')`,
        [userId],
      );
    });

    this.logger.log(`Contrato de uso de ${app} (${cfg.usagePackage}, rol ${cfg.baseRole}) listo para usuario ${userId}`);
    return 'ok';
  }

  /**
   * Contrato de uso de la app para facturar comisiones (lo piden Shotra y
   * Magenta por la ruta interna). Si el usuario no tiene, se crea y se le
   * liga el rol; si lo tiene (aunque esté suspendido), se devuelve tal cual.
   */
  async usageContractFor(app: BaseApp, userId: string): Promise<{ contractId: string; status: string }> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    const existing = await findUsageContract(this.dataSource, app, userId);
    if (existing) return { contractId: existing.id, status: existing.status };
    await this.ensureBaseAppAccess(app, userId);
    const created = await findUsageContract(this.dataSource, app, userId);
    if (!created) {
      // Acceso bloqueado sin contrato de uso (rol desactivado): se crea el
      // contrato para poder facturar, sin tocar el rol.
      const code = await this.entityCodeService.generateCode('Contract');
      const c = await createUsageContract(this.dataSource, app, userId, code);
      return { contractId: c.id, status: c.status };
    }
    return { contractId: created.id, status: created.status };
  }

  async sendContactEmail(data: { name: string; email: string; phone?: string; subject?: string; message: string; nit?: string; company?: string }) {
    const { name, email, phone, subject, message } = data;

    if (!name || !email || !message) {
      throw new BadRequestException('Nombre, email y mensaje son obligatorios.');
    }

    // «InOut en mi servidor» con NIT y empresa: queda como solicitud pendiente
    // en el panel de Authoriza (Contratos › Solicitudes en sitio). No frena el correo.
    await this.onpremRequests?.registerFromLanding({
      name, email, phone, subject, message,
      nit: typeof data.nit === 'string' ? data.nit : undefined,
      company: typeof data.company === 'string' ? data.company : undefined,
    });

    try {
      await this.notificationsService.sendContactForm(
        name,
        email,
        subject || 'Contacto desde Landing InOut',
        `${message}${phone ? '\n\nTeléfono: ' + phone : ''}`,
      );
    } catch (err) {
      this.logger.error(`Failed to send contact email: ${err.message}`);
      // Fallo del envío (no de los datos): 503 con el mensaje para el visitante
      if (err instanceof HttpException) throw err;
      throw new ServiceUnavailableException('No se pudo enviar el mensaje. Intenta de nuevo.');
    }

    return { success: true, message: 'Mensaje enviado exitosamente.' };
  }
}
