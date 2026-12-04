import MagentaPackagesSeed, { MAGENTA_COMMISSION_PACKAGE, MAGENTA_USAGE_DESCRIPTION } from './magenta-packages.seed';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

/** DataSource en memoria: paquetes, configuración de roles y el rol tecnicoMagenta. */
function crear(opts: { existing?: any; config?: any; role?: any } = {}) {
  const packages = {
    findOne: jest.fn(async () => opts.existing ?? null),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => Object.assign(x, { id: 'pkg-magenta' })),
  };
  const configs = {
    findOne: jest.fn(async () => opts.config ?? null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => x),
  };
  const roles = { findOne: jest.fn(async () => ('role' in opts ? opts.role : { id: 'rol-tecnico', strName: 'tecnicoMagenta' })) };
  const codes = {};
  const dataSource = {
    getRepository: (e: any) => (e === Package ? packages : e === ConfigurationPackage ? configs : e === Rol ? roles : e === EntityCode ? codes : null),
  };
  return { dataSource, packages, configs };
}

describe('Paquete MAGENTA COMISIONES', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode')
      .mockResolvedValue('PKG-0099' as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('se crea como contrato de uso: no facturable por Authoriza, interno, para Magenta y con el rol tecnicoMagenta', async () => {
    const { dataSource, packages, configs } = crear();
    await new MagentaPackagesSeed().run(dataSource as any);
    expect(packages.save).toHaveBeenCalledWith(expect.objectContaining({
      name: MAGENTA_COMMISSION_PACKAGE, price: 0, isBillable: false, showInLanding: false, targetApplication: 'Magenta', code: 'PKG-0099',
    }));
    expect(configs.save).toHaveBeenCalledWith(expect.objectContaining({ price: 0, totalAccount: 1, rol: expect.objectContaining({ strName: 'tecnicoMagenta' }) }));
  });

  it('es idempotente: si ya existen el paquete y su rol, no crea nada', async () => {
    const { dataSource, packages, configs } = crear({
      existing: { id: 'pkg-magenta', name: MAGENTA_COMMISSION_PACKAGE, isBillable: false, description: MAGENTA_USAGE_DESCRIPTION },
      config: { id: 'cfg' },
    });
    await new MagentaPackagesSeed().run(dataSource as any);
    expect(packages.save).not.toHaveBeenCalled();
    expect(configs.save).not.toHaveBeenCalled();
  });

  it('el paquete facturable de antes pasa a contrato de uso', async () => {
    const { dataSource, packages } = crear({ existing: { id: 'pkg-magenta', name: MAGENTA_COMMISSION_PACKAGE, isBillable: true }, config: { id: 'cfg' } });
    await new MagentaPackagesSeed().run(dataSource as any);
    expect(packages.save).toHaveBeenCalledWith(expect.objectContaining({ isBillable: false, description: MAGENTA_USAGE_DESCRIPTION }));
  });

  it('sin el rol tecnicoMagenta crea el paquete pero no asigna rol', async () => {
    const { dataSource, packages, configs } = crear({ role: null });
    await new MagentaPackagesSeed().run(dataSource as any);
    expect(packages.save).toHaveBeenCalled();
    expect(configs.save).not.toHaveBeenCalled();
  });
});
