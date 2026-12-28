import { assertInvoicedUnchanged, dueInstallments, installmentConcept, installmentPeriod, monthsCovered, normalizePaymentPlan, paymentPlanLabel, toYmd, PaymentPlan } from './payment-plan';

const contract = { value: '2400000.00', startDate: '2027-01-15', endDate: '2028-01-14' };
const rows = (...r: [string, number][]) => r.map(([dueDate, amount]) => ({ dueDate, amount }));
const advance = normalizePaymentPlan({ type: 'ADVANCE', installments: rows(['2027-01-15', 1200000], ['2027-02-15', 400000], ['2027-03-15', 400000], ['2027-04-15', 400000]) }, contract);
const full = normalizePaymentPlan({ type: 'FULL', installments: rows(['2027-01-15', 2400000]) }, contract);

describe('Plan de pagos del contrato', () => {
  it('numera las cuotas y las nombra', () => {
    expect(advance.installments.map((r) => r.number)).toEqual([1, 2, 3, 4]);
    expect(installmentConcept(advance, 1)).toBe('Anticipo del contrato (50 %)');
    expect(installmentConcept(advance, 3)).toBe('Saldo del contrato · cuota 2 de 3');
    expect(installmentConcept(full, 1)).toBe('Pago único del contrato');
    expect(paymentPlanLabel(advance)).toBe('Anticipo y 3 pagos');
    expect(paymentPlanLabel(full)).toBe('Pago único');
  });

  it.each([
    ['no suma el valor', rows(['2027-01-15', 1000000]), /deben ser iguales/],
    ['sin cuotas', [], /no tiene cuotas/],
    ['valor en cero', rows(['2027-01-15', 2400000], ['2027-02-15', 0]), /mayor que cero/],
    ['fecha imposible', rows(['2027-02-30', 2400000]), /fecha válida/],
    ['fechas en desorden', rows(['2027-03-15', 1200000], ['2027-02-15', 1200000]), /posterior/],
    ['antes del inicio', rows(['2027-01-14', 2400000]), /antes del inicio/],
    ['después del fin', rows(['2028-01-15', 2400000]), /después del fin/],
  ])('rechaza un plan que %s', (_n, installments, message) => {
    expect(() => normalizePaymentPlan({ type: 'CUSTOM', installments }, contract)).toThrow(message);
  });

  it('rechaza una cuota que no cabe en una factura', () => {
    expect(() => normalizePaymentPlan({ type: 'FULL', installments: rows(['2027-01-15', 120000000]) }, { ...contract, value: 120000000 })).toThrow(/máximo por factura/);
  });

  it('suma en centavos, sin errores de redondeo', () => {
    const third = normalizePaymentPlan({ type: 'INSTALLMENTS', installments: rows(['2027-01-15', 33.33], ['2027-02-15', 33.33], ['2027-03-15', 33.34]) }, { ...contract, value: 100 });
    expect(third.installments).toHaveLength(3);
  });

  it('cada cuota toca 5 días antes, y las atrasadas se ponen al día', () => {
    const due = (d: string, done: number[] = []) => dueInstallments(advance, new Date(`${d}T10:00:00`), done).map((r) => r.number);
    expect(due('2027-01-09')).toEqual([]);
    expect(due('2027-01-10')).toEqual([1]);
    expect(due('2027-02-10', [1])).toEqual([2]);
    expect(due('2027-03-20')).toEqual([1, 2, 3]);
  });

  it('cada pago cubre hasta el siguiente; el último, hasta el fin del contrato', () => {
    const period = (p: PaymentPlan, n: number) => { const { start, end } = installmentPeriod(p, n, contract.endDate); return [toYmd(start), toYmd(end), monthsCovered(start, end)]; };
    expect(period(full, 1)).toEqual(['2027-01-15', '2028-01-14', 12]);
    expect(period(advance, 1)).toEqual(['2027-01-15', '2027-02-14', 1]);
    expect(period(advance, 4)).toEqual(['2027-04-15', '2028-01-14', 9]);
  });

  it('una cuota facturada no se cambia ni se quita', () => {
    const changed: PaymentPlan = { ...advance, installments: advance.installments.map((r) => (r.number === 1 ? { ...r, amount: 1 } : r)) };
    expect(() => assertInvoicedUnchanged(advance, changed, [1])).toThrow(/ya tiene factura/);
    expect(() => assertInvoicedUnchanged(advance, null, [1])).toThrow(/ya tiene factura/);
    expect(() => assertInvoicedUnchanged(advance, changed, [2])).not.toThrow();
    expect(() => assertInvoicedUnchanged(advance, null, [])).not.toThrow();
  });
});
