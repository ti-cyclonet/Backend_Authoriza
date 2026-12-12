import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../user-roles/entities/user-role.entity';
import { Rol } from '../roles/entities/rol.entity';
import { Contract } from '../contract/entities/contract.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BusinessPartner, PartnerCommissionInstallment, PartnerLiquidation, PartnerReferral,
} from './entities/business-partner.entity';

/** Rol del portal del socio comercial en FactoNet (sembrado en initial-applications). */
export const PARTNER_ROLE = 'socioComercial';

/** Contraseña temporal aleatoria: el socio la cambia al entrar. */
export function temporaryPassword(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(10), (b) => abc[b % abc.length]).join('');
}

/**
 * Portal del socio comercial (fase 3): el administrador le da acceso con su
 * correo y el socio entra a FactoNet a ver sus clientes y sus comisiones.
 */
@Injectable()
export class PartnerAccessService {
  private readonly logger = new Logger(PartnerAccessService.name);

  constructor(
    @InjectRepository(BusinessPartner) private readonly partners: Repository<BusinessPartner>,
    @InjectRepository(PartnerReferral) private readonly referrals: Repository<PartnerReferral>,
    @InjectRepository(PartnerLiquidation) private readonly liquidations: Repository<PartnerLiquidation>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    @InjectRepository(Rol) private readonly roles: Repository<Rol>,
    private readonly codes: EntityCodeService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Da acceso al portal: usa la cuenta del correo del socio o la crea con una
   * contraseña temporal, le asigna el rol del portal y le avisa por correo.
   */
  async grant(partnerId: string) {
    const partner = await this.partners.findOne({ where: { id: partnerId } });
    if (!partner) throw new NotFoundException('Socio comercial no encontrado.');
    const email = String(partner.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('El socio necesita un correo válido para entrar al portal.');
    const role = await this.roles.findOne({ where: { strName: PARTNER_ROLE } });
    if (!role) throw new BadRequestException(`El rol ${PARTNER_ROLE} no existe todavía: reinicia Authoriza para sembrar los roles de FactoNet.`);

    let user = await this.users.createQueryBuilder('u').where('LOWER(u.strUserName) = :email', { email }).getOne();
    let password: string | null = null;
    if (!user) {
      password = temporaryPassword();
      user = await this.users.save(this.users.create({
        strUserName: email,
        strPassword: await bcrypt.hash(password, 10),
        code: await this.codes.generateCode('User'),
        strStatus: 'ACTIVE',
        isVerified: true,
        mustChangePassword: true,
        lastPasswordChange: new Date(),
      }));
    }

    const link = await this.userRoles.findOne({ where: { userId: user.id, roleId: role.id } });
    if (link) {
      if (link.status !== 'ACTIVE') await this.userRoles.update({ id: link.id }, { status: 'ACTIVE' });
    } else {
      await this.userRoles.save(this.userRoles.create({ userId: user.id, roleId: role.id, status: 'ACTIVE' }));
    }
    partner.userId = user.id;
    await this.partners.save(partner);

    const emailed = await this.notify(email, partner.name, password);
    this.logger.log(`Portal de socio ${partner.code}: ${password ? 'cuenta nueva' : 'cuenta existente'} ${email}`);
    return { userId: user.id, email, created: !!password, emailed };
  }

  /** Quita el acceso al portal (la cuenta sigue existiendo para sus otras apps). */
  async revoke(partnerId: string) {
    const partner = await this.partners.findOne({ where: { id: partnerId } });
    if (!partner) throw new NotFoundException('Socio comercial no encontrado.');
    const role = await this.roles.findOne({ where: { strName: PARTNER_ROLE } });
    if (partner.userId && role) await this.userRoles.update({ userId: partner.userId, roleId: role.id }, { status: 'INACTIVE' });
    return { revoked: true };
  }

  /** ¿El socio tiene acceso activo al portal? */
  async hasAccess(partner: Pick<BusinessPartner, 'userId'>): Promise<boolean> {
    if (!partner.userId) return false;
    const role = await this.roles.findOne({ where: { strName: PARTNER_ROLE } });
    if (!role) return false;
    return !!(await this.userRoles.findOne({ where: { userId: partner.userId, roleId: role.id, status: 'ACTIVE' } }));
  }

  /**
   * Estado de cuenta del socio de la sesión (para FactoNet): sus clientes,
   * la comisión de cada uno con sus cuotas, sus liquidaciones y los totales.
   */
  async statement(userId: string) {
    const partner = await this.partners.findOne({ where: { userId } });
    if (!partner) throw new NotFoundException('Tu usuario no está ligado a un socio comercial.');
    const refs = await this.referrals.find({ where: { partner: { id: partner.id } }, relations: ['installments'], order: { createdAt: 'DESC' } });
    const contracts = refs.length ? await this.contracts.find({ where: { id: In(refs.map((r) => r.contractId)) } }) : [];
    const byId = new Map(contracts.map((c) => [c.id, c]));
    const liqs = await this.liquidations.find({ where: { partner: { id: partner.id } }, order: { period: 'DESC' } });

    const allQ: PartnerCommissionInstallment[] = refs.flatMap((r) => r.installments || []);
    const sum = (st: string[]) => allQ.filter((q) => st.includes(q.status)).reduce((s, q) => s + Number(q.amount), 0);
    return {
      partner: { code: partner.code, name: partner.name },
      totals: {
        commission: refs.filter((r) => ['ACTIVE', 'COMPLETED'].includes(r.status)).reduce((s, r) => s + Number(r.commissionTotal || 0), 0),
        scheduled: sum(['SCHEDULED', 'HELD']),
        accrued: sum(['ACCRUED', 'LIQUIDATED']),
        paid: sum(['PAID']),
        paidNet: liqs.filter((l) => l.status === 'PAID').reduce((s, l) => s + Number(l.netAmount), 0),
      },
      clients: refs.map((r) => {
        const c: any = byId.get(r.contractId);
        const bd = c?.user?.basicData;
        const client = bd?.legalEntityData?.businessName
          || [bd?.naturalPersonData?.firstName, bd?.naturalPersonData?.firstSurname].filter(Boolean).join(' ')
          || 'Cliente';
        return {
          client,
          plan: c?.package?.name ?? null,
          since: r.createdAt,
          status: r.status,
          statusReason: r.status === 'NOT_ELIGIBLE' || r.status === 'PENDING' ? r.statusReason : null,
          commissionTotal: r.commissionTotal != null ? Number(r.commissionTotal) : null,
          payoutMode: r.payoutMode,
          endsOn: r.originalEndDate,
          installments: (r.installments || [])
            .sort((a, b) => a.number - b.number)
            .map((q) => ({ number: q.number, period: q.period, amount: Number(q.amount), status: q.status, requiresFirstPayment: q.requiresFirstPayment })),
        };
      }),
      liquidations: liqs.map((l) => ({
        period: l.period, grossAmount: Number(l.grossAmount), retentionPercent: Number(l.retentionPercent),
        retentionAmount: Number(l.retentionAmount), netAmount: Number(l.netAmount), status: l.status,
        paidAt: l.paidAt, paymentReference: l.paymentReference,
      })),
    };
  }

  private async notify(email: string, name: string, password: string | null): Promise<boolean> {
    try {
      await this.notifications.sendByTemplate('PASSWORD_RESET', email, {
        customerName: name,
        email,
        resetMessage: 'CycloNet te dio acceso al portal de socios comerciales en FactoNet: ahí ves los clientes que trajiste, tus comisiones y tus pagos.',
        nextStep: password
          ? `Entra a FactoNet con tu correo y esta contraseña temporal: ${password}. Al entrar se te pedirá cambiarla por una propia.`
          : 'Entra a FactoNet con tu correo y tu contraseña de siempre.',
        resetDate: new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'long', timeStyle: 'short' }),
        year: new Date().getFullYear().toString(),
      });
      return true;
    } catch (err: any) {
      this.logger.warn(`Aviso del portal a ${email}: ${err?.message || err}`);
      return false;
    }
  }
}
