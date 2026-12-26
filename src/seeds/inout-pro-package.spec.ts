import InoutProPackageSeed, { INOUT_PRO_PRECIO } from './inout-pro-package.seed';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { Rol } from '../roles/entities/rol.entity';

function crear(existente: any = null) {
  const guardados: any[] = [];
  const packages = {
    findOne: jest.fn(async () => existente),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => { x.id ??= 'pkg-1'; guardados.push(x); return x; }),
  };
  const ulv = { findOne: jest.fn(async () => ({})), create: jest.fn(), save: jest.fn() };
  const roles = { findOne: jest.fn(async () => null) };
  const dataSource = {
    getRepository: (e: any) => (e === Package ? packages : e === UsageLimitVariable ? ulv : e === Rol ? roles : {}),
  };
  return { dataSource, guardados };
}

const enBase = (extra: any) => ({ id: 'pkg-pro', name: 'CN-01 PRO', displayOrder: 2, isHighlighted: true, annualPrice: null, ...extra });

describe('Precio del plan CN-01 PRO de InOut', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode')
      .mockResolvedValue('PKG-0001' as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('el anual es 5% menos que doce meses', () => {
    expect(INOUT_PRO_PRECIO.anual / (INOUT_PRO_PRECIO.mensual * 12)).toBeCloseTo(0.95, 3);
  });

  it('crea el paquete con el precio nuevo', async () => {
    const { dataSource, guardados } = crear();
    await new InoutProPackageSeed().run(dataSource as any);
    expect(guardados[0]).toEqual(expect.objectContaining({ price: 119900, annualPrice: 1366800 }));
  });

  it('actualiza el paquete que sigue con el precio anterior (decimal como texto)', async () => {
    const pkg = enBase({ price: '85000.00' });
    const { dataSource, guardados } = crear(pkg);
    await new InoutProPackageSeed().run(dataSource as any);
    expect(guardados).toEqual([expect.objectContaining({ id: 'pkg-pro', price: 119900, annualPrice: 1366800 })]);
  });

  it('no pisa un precio ajustado a mano ni vuelve a guardar en el siguiente arranque', async () => {
    for (const price of ['95000.00', '119900.00']) {
      const pkg = enBase({ price });
      const { dataSource, guardados } = crear(pkg);
      await new InoutProPackageSeed().run(dataSource as any);
      expect(guardados).toHaveLength(0);
      expect(pkg.price).toBe(price);
    }
  });
});
