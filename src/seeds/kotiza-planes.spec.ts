import KotizaPlanesSeed, { KOTIZA_PLANES, KOTIZA_VARIABLES, KOTIZA_ILIMITADO } from './kotiza-planes.seed';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

/** DataSource en memoria con paquetes, variables, configuración y el rol userKotiza. */
function crear(opts: { paquetes?: Record<string, any>; variables?: any[]; role?: any } = {}) {
  const paquetes: Record<string, any> = { ...(opts.paquetes ?? {}) };
  const variables: any[] = [...(opts.variables ?? [])];
  const configs: any[] = [];
  let n = 0;
  const packages = {
    findOne: jest.fn(async ({ where }: any) => paquetes[where.name] ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => { x.id ??= `pkg-${++n}`; paquetes[x.name] = x; return x; }),
  };
  const ulv = {
    findOne: jest.fn(async ({ where }: any) => variables.find((v) => v.packageId === where.packageId && v.variableName === where.variableName) ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => { if (!variables.includes(x)) variables.push(x); return x; }),
  };
  const config = {
    findOne: jest.fn(async ({ where }: any) => configs.find((c) => c.package.id === where.package.id) ?? null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => { configs.push(x); return x; }),
  };
  const roles = { findOne: jest.fn(async () => ('role' in opts ? opts.role : { id: 'rol-kotiza', strName: 'userKotiza' })) };
  const dataSource = {
    getRepository: (e: any) => (e === Package ? packages : e === UsageLimitVariable ? ulv : e === ConfigurationPackage ? config : e === Rol ? roles : e === EntityCode ? {} : null),
  };
  return { dataSource, paquetes, variables, configs, packages };
}

describe('Planes pagos de Kotiza', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode')
      .mockResolvedValue('PKG-0200' as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('crea BÁSICO, NEGOCIO y PRO facturables, en la landing de Kotiza y con el rol userKotiza', async () => {
    const { dataSource, paquetes, configs } = crear();
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(Object.keys(paquetes)).toEqual(['KOTIZA BÁSICO', 'KOTIZA NEGOCIO', 'KOTIZA PRO']);
    for (const p of Object.values(paquetes)) {
      expect(p).toEqual(expect.objectContaining({ isBillable: true, showInLanding: true, targetApplication: 'Kotiza' }));
      expect(Number(p.price)).toBeGreaterThan(0);
    }
    expect(paquetes['KOTIZA NEGOCIO']).toEqual(expect.objectContaining({ price: 99900, annualPrice: 999000, isHighlighted: true }));
    expect(configs).toHaveLength(3);
  });

  it('cada plan trae sus variables de Kotiza; "sin límite" nunca es 0', async () => {
    const { dataSource, variables, paquetes } = crear();
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(variables).toHaveLength(KOTIZA_PLANES.length * KOTIZA_VARIABLES.length);
    expect(variables.every((v) => v.targetApplication === 'Kotiza')).toBe(true);
    const pro = paquetes['KOTIZA PRO'].id;
    expect(variables.find((v) => v.packageId === pro && v.variableName === 'kotizaCotizacionesMes').maxValue).toBe(KOTIZA_ILIMITADO);
    const basico = paquetes['KOTIZA BÁSICO'].id;
    expect(variables.find((v) => v.packageId === basico && v.variableName === 'kotizaCotizadores').maxValue).toBe(1);
  });

  it('no pisa el precio cambiado desde el panel, pero sí corrige las variables', async () => {
    const existente = { id: 'pkg-negocio', name: 'KOTIZA NEGOCIO', price: 45000, annualPrice: 450000 };
    const vieja = { packageId: 'pkg-negocio', variableName: 'kotizaCotizadores', displayName: 'x', limitType: 'quantity', maxValue: 2 };
    const { dataSource, paquetes, variables } = crear({ paquetes: { 'KOTIZA NEGOCIO': existente }, variables: [vieja] });
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(paquetes['KOTIZA NEGOCIO'].price).toBe(45000);
    expect(variables.find((v) => v.packageId === 'pkg-negocio' && v.variableName === 'kotizaCotizadores').maxValue).toBe(3);
  });

  it('sube al precio nuevo el paquete que sigue con el precio de lista anterior', async () => {
    // Postgres devuelve los decimales como texto
    const existente = { id: 'pkg-pro', name: 'KOTIZA PRO', price: '79900.00', annualPrice: '799000.00' };
    const { dataSource, paquetes } = crear({ paquetes: { 'KOTIZA PRO': existente } });
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(paquetes['KOTIZA PRO']).toEqual(expect.objectContaining({ id: 'pkg-pro', price: 199900, annualPrice: 1999000 }));
  });

  it('no toca el precio si solo coincide el mensual (el anual se cambió en el panel)', async () => {
    const existente = { id: 'pkg-pro', name: 'KOTIZA PRO', price: '79900.00', annualPrice: '700000.00' };
    const { dataSource, paquetes } = crear({ paquetes: { 'KOTIZA PRO': existente } });
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(paquetes['KOTIZA PRO']).toEqual(expect.objectContaining({ price: '79900.00', annualPrice: '700000.00' }));
  });

  it('es idempotente', async () => {
    const { dataSource, packages, variables, configs } = crear();
    await new KotizaPlanesSeed().run(dataSource as any);
    const guardados = packages.save.mock.calls.length;
    await new KotizaPlanesSeed().run(dataSource as any);
    expect(packages.save.mock.calls.length).toBe(guardados);
    expect(variables).toHaveLength(KOTIZA_PLANES.length * KOTIZA_VARIABLES.length);
    expect(configs).toHaveLength(3);
  });
});
