import InoutEnterprisePackageSeed, { INOUT_ENTERPRISE, INOUT_VARIABLES_IA } from './inout-enterprise-package.seed';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { Rol } from '../roles/entities/rol.entity';

function crear(existente: any = null) {
  const guardados: any[] = [];
  const variables: any[] = [];
  const packages = {
    findOne: jest.fn(async () => existente),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn(async (x: any) => { x.id ??= 'pkg-1'; guardados.push(x); return x; }),
  };
  const ulv = { findOne: jest.fn(async () => null), create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => variables.push(x)), delete: jest.fn() };
  const roles = { findOne: jest.fn(async () => null) };
  const dataSource = {
    getRepository: (e: any) => (e === Package ? packages : e === UsageLimitVariable ? ulv : e === Rol ? roles : {}),
  };
  return { dataSource, guardados, variables, ulv };
}

const enBase = (extra: any) => ({ id: 'pkg-ent', name: 'CN-02 ENTERPRISE', displayOrder: 3, price: '199000.00', description: 'Otra', badge: null, ...extra });

describe('Plan CN-02 ENTERPRISE de InOut', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode')
      .mockResolvedValue('PKG-0001' as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('se crea a $199.000 al mes y sin límites de cantidad', async () => {
    const { dataSource, guardados, variables } = crear();
    await new InoutEnterprisePackageSeed().run(dataSource as any);
    expect(guardados[0]).toEqual(expect.objectContaining({ price: 199000, ctaType: 'contact', badge: 'Sin límites' }));
    const cantidades = variables.filter(v => v.variableName !== 'nDiasUso');
    expect(cantidades.length).toBeGreaterThan(0);
    expect(cantidades.every(v => v.maxValue === 999999)).toBe(true);
  });

  it('no ofrece las funciones de IA y retira las que ya estaban, solo de este paquete', async () => {
    const { dataSource, variables, ulv } = crear(enBase({}));
    await new InoutEnterprisePackageSeed().run(dataSource as any);
    expect(variables.some(v => INOUT_VARIABLES_IA.includes(v.variableName))).toBe(false);
    const filtro = ulv.delete.mock.calls[0][0];
    expect(filtro.packageId).toBe('pkg-ent');
    expect(filtro.variableName.value).toEqual(INOUT_VARIABLES_IA);
  });

  it('cambia el texto y la etiqueta anteriores', async () => {
    const { dataSource, guardados } = crear(enBase({ description: INOUT_ENTERPRISE.descripcionAnterior, badge: INOUT_ENTERPRISE.etiquetaAnterior }));
    await new InoutEnterprisePackageSeed().run(dataSource as any);
    expect(guardados).toEqual([expect.objectContaining({ description: INOUT_ENTERPRISE.descripcion, badge: 'Sin límites', price: '199000.00' })]);
  });

  it('no pisa el precio ni los textos ajustados a mano', async () => {
    const pkg = enBase({ price: '249900.00', description: 'Mi texto', badge: 'Mi etiqueta' });
    const { dataSource, guardados } = crear(pkg);
    await new InoutEnterprisePackageSeed().run(dataSource as any);
    expect(guardados).toHaveLength(0);
    expect(pkg.price).toBe('249900.00');
  });
});
