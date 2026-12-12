import * as bcrypt from 'bcrypt';
import { PartnerAccessService, temporaryPassword } from './partner-access.service';

function repo<T extends { id?: string }>(rows: T[] = []) {
  let seq = 0;
  const match = (row: any, where: any): boolean => Object.entries(where || {}).every(([k, v]: [string, any]) =>
    v !== null && typeof v === 'object' ? match(row[k] ?? {}, v) : row[k] === v);
  return {
    rows,
    create: (x: any) => ({ ...x }),
    find: jest.fn(async (opts: any = {}) => rows.filter((r) => match(r, opts.where))),
    findOne: jest.fn(async (opts: any) => rows.find((r) => match(r, opts.where)) ?? null),
    save: jest.fn(async (x: any) => {
      if (!x.id) x.id = `id-${++seq}`;
      const i = rows.findIndex((r) => r.id === x.id);
      if (i >= 0) rows[i] = x; else rows.push(x);
      return x;
    }),
    update: jest.fn(async (where: any, data: any) => { rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); }),
  };
}

function montar({ usuarios = [] as any[], roles = [{ id: 'rol-socio', strName: 'socioComercial' }], email = 'socio@caribe.co' } = {}) {
  const partners = repo<any>([{ id: 'p1', code: 'SC-0001', name: 'Distribuidora Caribe', email, userId: null, status: 'ACTIVE' }]);
  const users: any = repo<any>(usuarios);
  users.createQueryBuilder = () => {
    let email = '';
    const qb: any = { where: (_: string, p: any) => { email = p.email; return qb; }, getOne: async () => users.rows.find((u: any) => u.strUserName.toLowerCase() === email) ?? null };
    return qb;
  };
  const userRoles = repo<any>([]);
  const notifications = { sendByTemplate: jest.fn(async () => undefined) };
  const service = new PartnerAccessService(
    partners as any, repo() as any, repo() as any, repo() as any, users, userRoles as any, repo(roles as any) as any,
    { generateCode: async () => 'US-0099' } as any, notifications as any,
  );
  return { service, partners, users, userRoles, notifications };
}

describe('Portal del socio comercial: acceso', () => {
  it('contraseña temporal aleatoria de 10 caracteres, sin caracteres confusos', () => {
    const a = temporaryPassword();
    expect(a).toMatch(/^[A-HJ-NP-Za-km-z2-9]{10}$/);
    expect(temporaryPassword()).not.toBe(a);
  });

  it('sin cuenta: la crea con contraseña temporal, le da el rol y le avisa', async () => {
    const m = montar();
    const r = await m.service.grant('p1');
    expect(r).toEqual(expect.objectContaining({ email: 'socio@caribe.co', created: true, emailed: true }));
    const u = m.users.rows[0];
    expect(u).toEqual(expect.objectContaining({ strUserName: 'socio@caribe.co', mustChangePassword: true, isVerified: true, strStatus: 'ACTIVE', code: 'US-0099' }));
    expect(m.userRoles.rows).toEqual([expect.objectContaining({ userId: u.id, roleId: 'rol-socio', status: 'ACTIVE' })]);
    expect(m.partners.rows[0].userId).toBe(u.id);
    const [, to, vars] = (m.notifications.sendByTemplate.mock.calls[0] as unknown) as [string, string, any];
    expect(to).toBe('socio@caribe.co');
    const temp = /contraseña temporal: (\S+)\./.exec(vars.nextStep)?.[1] as string;
    expect(await bcrypt.compare(temp, u.strPassword)).toBe(true);
  });

  it('con cuenta (correo en otras mayúsculas): la reutiliza sin tocar su contraseña', async () => {
    const m = montar({ usuarios: [{ id: 'u9', strUserName: 'Socio@Caribe.co', strPassword: 'hash-propio' }] });
    const r = await m.service.grant('p1');
    expect(r.created).toBe(false);
    expect(m.users.rows[0].strPassword).toBe('hash-propio');
    expect(m.partners.rows[0].userId).toBe('u9');
    expect(((m.notifications.sendByTemplate.mock.calls[0] as unknown) as any[])[2].nextStep).toContain('contraseña de siempre');
  });

  it('reactivar un acceso quitado no duplica el rol', async () => {
    const m = montar();
    await m.service.grant('p1');
    await m.service.revoke('p1');
    expect(m.userRoles.rows[0].status).toBe('INACTIVE');
    await m.service.grant('p1');
    expect(m.userRoles.rows).toHaveLength(1);
    expect(m.userRoles.rows[0].status).toBe('ACTIVE');
  });

  it('sin correo o sin el rol sembrado, no da acceso', async () => {
    await expect(montar({ email: '' }).service.grant('p1')).rejects.toThrow('correo válido');
    await expect(montar({ roles: [] }).service.grant('p1')).rejects.toThrow('socioComercial');
  });
});
