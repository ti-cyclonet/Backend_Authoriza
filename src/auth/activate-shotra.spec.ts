import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { SelfRegistrationService } from './self-registration.service';

/**
 * Acceso base a Shotra y Magenta, SIN paquete ni contrato: el rol de la app
 * (userShotra, tecnicoMagenta) + adminInvoices con contractId null. Solo el
 * dueño (con su contraseña) puede activarlo, y nunca se reactiva un acceso
 * suspendido ni una cuenta desactivada. Un paquete de beneficios cancelado
 * (p. ej. SHOTRA PRO) no bloquea el acceso base.
 */
describe('SelfRegistrationService · acceso base (Shotra, Magenta) con cuenta existente', () => {
  const PASSWORD = 'clave-correcta-123';
  let hash: string;
  const consents = { acceptTerms: true, acceptHabeasData: true, termsVersion: 't1', habeasDataVersion: 'h1' };

  type RoleRow = { status: string; contractId: string | null; contractStatus?: string | null; packageName?: string | null };

  /** Arma el servicio con lo justo: usuario, roles de la app y contratos SHOTRA FREE antiguos. */
  function setup(opts: { user?: any; roles?: RoleRow[]; legacyFree?: { status: string }[] }) {
    const userRepository = { findOne: jest.fn(async () => opts.user ?? null), save: jest.fn() };
    const queries: { sql: string; params: any[] }[] = [];
    const dataSource = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM user_roles ur')) return (opts.roles ?? []).map((r) => ({ contractStatus: null, packageName: null, ...r }));
        if (sql.includes('FROM contract c JOIN package')) return opts.legacyFree ?? [];
        return [];
      }),
      transaction: jest.fn(async (cb: any) => cb({
        findOne: jest.fn(async (_e: any, { where }: any) => ({ id: `rol-${where.strName}` })),
        query: jest.fn(async (sql: string, params: any[] = []) => { queries.push({ sql, params }); return []; }),
      })),
    };
    const consentsService = {
      assertAccepted: jest.fn((c: any) => { if (!c?.acceptTerms || !c?.acceptHabeasData) throw new Error('CONSENT_REQUIRED'); }),
      record: jest.fn(async () => undefined),
    };
    const service = new SelfRegistrationService(
      userRepository as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      dataSource as any, { generateCode: jest.fn(async () => 'CTR-1') } as any, {} as any, {} as any, consentsService as any,
    );
    return { service, dataSource, consentsService, queries };
  }

  beforeAll(async () => { hash = await bcrypt.hash(PASSWORD, 4); });

  const verifiedUser = () => ({ id: 'u1', strUserName: 'ana@x.co', strPassword: hash, isVerified: true, strStatus: 'ACTIVE' });
  const inserts = (queries: { sql: string; params: any[] }[]) => queries.filter((q) => q.sql.startsWith('INSERT INTO user_roles'));

  describe('activateShotraForExistingUser', () => {
    it('contraseña errada → 401 y no registra términos ni da acceso', async () => {
      const { service, consentsService, dataSource } = setup({ user: verifiedUser() });
      await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: 'otra', ...consents }))
        .rejects.toBeInstanceOf(UnauthorizedException);
      expect(consentsService.record).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('correo inexistente → el mismo 401 (no revela cuentas)', async () => {
      const { service } = setup({ user: null });
      await expect(service.activateShotraForExistingUser({ email: 'nadie@x.co', password: PASSWORD, ...consents }))
        .rejects.toThrow('Correo o contraseña incorrectos.');
    });

    it('sin aceptar los términos → no sigue', async () => {
      const { service, dataSource } = setup({ user: verifiedUser() });
      await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD } as any)).rejects.toThrow();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('contrato SHOTRA FREE antiguo suspendido → 403 y no lo reactiva', async () => {
      const { service, consentsService, dataSource } = setup({ user: verifiedUser(), legacyFree: [{ status: 'SUSPENDED' }] });
      await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(consentsService.record).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('rol base desactivado por un administrador → 403', async () => {
      const { service } = setup({ user: verifiedUser(), roles: [{ status: 'INACTIVE', contractId: null }] });
      await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('paquete PRO cancelado NO bloquea: vuelve al acceso base', async () => {
      const { service, queries } = setup({
        user: verifiedUser(),
        roles: [{ status: 'INACTIVE', contractId: 'c-pro', contractStatus: 'CANCELLED', packageName: 'SHOTRA PRO' }],
      });
      const r = await service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents });
      expect(r.success).toBe(true);
      expect(inserts(queries)).toHaveLength(2);
    });

    it('cuenta CycloNet desactivada → 403', async () => {
      const { service } = setup({ user: { ...verifiedUser(), strStatus: 'INACTIVE' } });
      await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('todo bien → términos (SHOTRA_ACTIVATE), userShotra + adminInvoices SIN contrato, sin forzar ACTIVE', async () => {
      const { service, consentsService, dataSource, queries } = setup({ user: verifiedUser() });
      const r = await service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents });
      expect(r.success).toBe(true);
      expect(consentsService.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', application: 'Shotra', source: 'SHOTRA_ACTIVATE' }));
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      const ins = inserts(queries);
      expect(ins.map((q) => q.params)).toEqual([['u1', 'rol-userShotra'], ['u1', 'rol-adminInvoices']]);
      expect(ins.every((q) => q.sql.includes('NULL'))).toBe(true);
      const statusUpdate = queries.find((q) => q.sql.includes('"strStatus" = \'ACTIVE\''));
      expect(statusUpdate?.sql).toContain("IN ('UNCONFIRMED', 'CONFIRMED')");
    });
  });

  describe('activateMagentaForExistingUser', () => {
    it('da tecnicoMagenta + adminInvoices sin contrato, con términos de Magenta y trato de usted', async () => {
      const { service, consentsService, queries } = setup({ user: verifiedUser() });
      const r = await service.activateMagentaForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents });
      expect(r.message).toBe('Se activó Magenta en su cuenta CycloNet.');
      expect(consentsService.record).toHaveBeenCalledWith(expect.objectContaining({ application: 'Magenta', source: 'MAGENTA_ACTIVATE' }));
      expect(inserts(queries).map((q) => q.params)).toEqual([['u1', 'rol-tecnicoMagenta'], ['u1', 'rol-adminInvoices']]);
    });

    it('rol tecnicoMagenta desactivado → 403 en usted', async () => {
      const { service } = setup({ user: verifiedUser(), roles: [{ status: 'INACTIVE', contractId: null }] });
      await expect(service.activateMagentaForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
        .rejects.toThrow('Su acceso a Magenta está suspendido. Escríbanos para revisarlo.');
    });
  });

  describe('registerShotraUser con un correo que ya existe', () => {
    const form = { email: 'ana@x.co', firstName: 'Ana', firstSurname: 'Ruiz', phone: '3001234567', ...consents };

    it('contraseña distinta → 409 ACCOUNT_EXISTS, sin términos ni acceso', async () => {
      const { service, consentsService, dataSource } = setup({ user: verifiedUser() });
      await expect(service.registerShotraUser({ ...form, password: 'otra' })).rejects.toBeInstanceOf(ConflictException);
      expect(consentsService.record).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('su misma contraseña → habilita Shotra', async () => {
      const { service, dataSource } = setup({ user: verifiedUser() });
      const r = await service.registerShotraUser({ ...form, password: PASSWORD });
      expect(r.verificationRequired).toBe(false);
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it('su contraseña pero acceso suspendido → 403 (antes lo reactivaba)', async () => {
      const { service, dataSource } = setup({ user: verifiedUser(), legacyFree: [{ status: 'CANCELLED' }] });
      await expect(service.registerShotraUser({ ...form, password: PASSWORD })).rejects.toBeInstanceOf(ForbiddenException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });
  });
});
