import { PackageService } from './package.service';

describe('PackageService.findForLanding', () => {
  const v = (variableName: string, displayName: string, maxValue: number, limitType = 'quantity') =>
    ({ variableName, displayName, maxValue, limitType, targetApplication: 'Inout' });

  it('lista funciones, luego cantidades y al final la duración', async () => {
    const pkg = {
      id: 'p', name: 'INOUT FREE', price: 0, ctaType: 'register', images: [],
      usageLimitVariables: [
        v('nDiasUso', 'Días de uso', 30), v('nCorreos', 'Correos enviados', 50), v('fCredito', 'Ventas a crédito', 1, 'feature'),
        v('nBodegas', 'Bodegas', 999999), v('fCombosPromos', 'Combos y promociones', 0, 'feature'), v('fTiendaOnline', 'Tienda online', 1, 'feature'),
      ],
    };
    const repo = { find: jest.fn(async () => [pkg]) };
    const service = new (PackageService as any)(repo, {}, {}, {}, {});
    const [plan] = await service.findForLanding('Inout');
    expect(plan.features).toEqual(['Ventas a crédito', 'Tienda online', '50 Correos enviados', 'Bodegas Ilimitados', 'Disponible por 30 días']);
    // Comparativo: también las funciones que el plan no trae
    expect(plan.comparison).toEqual([
      { key: 'fCredito', label: 'Ventas a crédito', kind: 'feature', included: true, value: null },
      { key: 'fCombosPromos', label: 'Combos y promociones', kind: 'feature', included: false, value: null },
      { key: 'fTiendaOnline', label: 'Tienda online', kind: 'feature', included: true, value: null },
      { key: 'nCorreos', label: 'Correos enviados', kind: 'quantity', included: true, value: '50' },
      { key: 'nBodegas', label: 'Bodegas', kind: 'quantity', included: true, value: 'Ilimitado' },
    ]);
    expect(plan.trialDays).toBe(30);
  });

  it('no anuncia los cupos de cobranza de FactoNet mientras no se publique', async () => {
    const vars = [{ ...v('nComprobantes', 'Comprobantes al mes', 150), targetApplication: 'FactoNet' }, { ...v('nClientesCobro', 'Clientes a los que puedes cobrar', 20), targetApplication: 'FactoNet' }];
    const repo = { find: jest.fn(async () => [{ id: 'p', name: 'FACTONET INICIA', price: 59000, images: [], usageLimitVariables: vars }]) };
    const [plan] = await new (PackageService as any)(repo, {}, {}, {}, {}).findForLanding('FactoNet');
    expect(plan.features).toEqual(['150 Comprobantes al mes']);
    expect(plan.comparison.map((c: any) => c.key)).toEqual(['nComprobantes']);
  });
});
