import KotizaPackagesSeed, { KOTIZA_BASE_PACKAGE } from './kotiza-packages.seed';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';
import { BASE_APPS } from '../auth/base-apps';

/** DataSource en memoria: paquetes, configuración de roles y el rol userKotiza. */
function crear(opts: { existing?: any; config?: any; role?: any } = {}) {
  const packages = {
    findOne: jest.fn(async () => opts.existing ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => Object.assign(x, { id: 'pkg-kotiza' })),
  };
  const configs = {
    findOne: jest.fn(async () => opts.config ?? null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => x),
  };
  const roles = { findOne: jest.fn(async () => ('role' in opts ? opts.role : { id: 'rol-kotiza', strName: 'userKotiza' })) };
  const dataSource = {
    getRepository: (e: any) => (e === Package ? packages : e === ConfigurationPackage ? configs : e === Rol ? roles : e === EntityCode ? {} : null),
  };
  return { dataSource, packages, configs };
}

describe('Paquete KOTIZA BASE', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode')
      .mockResolvedValue('PKG-0100' as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('es el contrato de uso de Kotiza en las apps de acceso base', () => {
    expect(BASE_APPS.Kotiza).toEqual(expect.objectContaining({ baseRole: 'userKotiza', usagePackage: KOTIZA_BASE_PACKAGE, verifyPath: 'verify-kotiza' }));
  });

  it('se crea gratis, no facturable por Authoriza, interno, para Kotiza y con el rol userKotiza', async () => {
    const { dataSource, packages, configs } = crear();
    await new KotizaPackagesSeed().run(dataSource as any);
    expect(packages.save).toHaveBeenCalledWith(expect.objectContaining({
      name: KOTIZA_BASE_PACKAGE, price: 0, isBillable: false, showInLanding: false, targetApplication: 'Kotiza', code: 'PKG-0100',
    }));
    expect(configs.save).toHaveBeenCalledWith(expect.objectContaining({ price: 0, totalAccount: 1, rol: expect.objectContaining({ strName: 'userKotiza' }) }));
  });

  it('es idempotente: si ya existen el paquete y su rol, no crea nada', async () => {
    const { dataSource, packages, configs } = crear({ existing: { id: 'pkg-kotiza', name: KOTIZA_BASE_PACKAGE }, config: { id: 'cfg' } });
    await new KotizaPackagesSeed().run(dataSource as any);
    expect(packages.save).not.toHaveBeenCalled();
    expect(configs.save).not.toHaveBeenCalled();
  });

  it('sin el rol userKotiza crea el paquete pero no asigna rol', async () => {
    const { dataSource, packages, configs } = crear({ role: null });
    await new KotizaPackagesSeed().run(dataSource as any);
    expect(packages.save).toHaveBeenCalled();
    expect(configs.save).not.toHaveBeenCalled();
  });
});
