import {
  commissionTotal, eligibility, netContractValue, nextSequentialCode, normalizeCode, overlaps,
  periodOf, pickPolicy, planInstallments, shiftPeriod, termMonths,
} from './partner-commission-rules';

describe('Comisión de socios comerciales: reglas', () => {
  it('normaliza el código y rechaza lo que no lo es', () => {
    expect(normalizeCode(' sc-0007 ')).toBe('SC-0007');
    expect(normalizeCode('ALIADO 22')).toBe('ALIADO22');
    expect(normalizeCode('ab')).toBeNull();
    expect(normalizeCode('-ABC')).toBeNull();
    expect(normalizeCode('con/barra')).toBeNull();
    expect(normalizeCode(123 as any)).toBeNull();
  });

  it('genera el siguiente código consecutivo', () => {
    expect(nextSequentialCode([])).toBe('SC-0001');
    expect(nextSequentialCode(['SC-0001', 'SC-0009', 'PROPIO-1'])).toBe('SC-0010');
  });

  it('meses del contrato', () => {
    expect(termMonths('2026-01-15', '2027-01-15')).toBe(12);
    expect(termMonths('2026-01-15', '2026-07-15')).toBe(6);
    expect(termMonths('2026-01-15', null)).toBe(12);
    expect(termMonths('2026-03-01', '2026-02-01')).toBe(12);
  });

  it('periodos en hora de Colombia', () => {
    expect(periodOf(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11');
    expect(shiftPeriod('2026-11', 3)).toBe('2027-02');
  });

  describe('valor neto del contrato', () => {
    it('sin descuentos es el valor total', () => {
      expect(netContractValue({ value: 708000, mode: 'MONTHLY', months: 12 })).toBe(708000);
    });
    it('FactoNet: descuenta el mes gratis', () => {
      expect(netContractValue({ value: 708000, mode: 'MONTHLY', months: 12, freeMonthsCredit: 1 })).toBe(649000);
    });
    it('descuento de la primera factura sobre un mes (mensual) o sobre el año (anual)', () => {
      expect(netContractValue({ value: 1200000, mode: 'MONTHLY', months: 12, firstInvoiceDiscountPct: 50 })).toBe(1150000);
      expect(netContractValue({ value: 1000000, mode: 'ANNUAL', months: 12, firstInvoiceDiscountPct: 10 })).toBe(900000);
    });
    it('descuento de la siguiente factura sobre un mes', () => {
      expect(netContractValue({ value: 1200000, mode: 'ANNUAL', months: 12, nextInvoiceDiscountPct: 20 })).toBe(1180000);
    });
    it('nunca negativo', () => {
      expect(netContractValue({ value: 100, mode: 'MONTHLY', months: 1, freeMonthsCredit: 5 })).toBe(0);
    });
  });

  it('comisión total en pesos enteros', () => {
    expect(commissionTotal(649000, 10)).toBe(64900);
    expect(commissionTotal(100001, 15)).toBe(15000);
    expect(commissionTotal(500000, 150)).toBe(500000);
  });

  describe('cuotas', () => {
    it('pago único: una cuota que espera el primer pago del cliente', () => {
      expect(planInstallments(64900, 'UPFRONT', 12, '2026-12')).toEqual([
        { number: 1, period: '2026-12', amount: 64900, requiresFirstPayment: true },
      ]);
    });
    it('mensual: 100 % / meses, la última absorbe la diferencia', () => {
      const q = planInstallments(64900, 'MONTHLY', 12, '2026-12');
      expect(q).toHaveLength(12);
      expect(q[0]).toEqual({ number: 1, period: '2026-12', amount: 5408, requiresFirstPayment: false });
      expect(q[11]).toEqual({ number: 12, period: '2027-11', amount: 5412, requiresFirstPayment: false });
      expect(q.reduce((s, x) => s + x.amount, 0)).toBe(64900);
    });
  });

  describe('políticas', () => {
    const general = { id: 'g', partnerId: null, validFrom: '2026-01', validTo: null };
    const propia = { id: 'p', partnerId: 'socio-1', validFrom: '2026-12', validTo: '2027-06' };
    it('la del socio manda sobre la general en su vigencia', () => {
      expect(pickPolicy([general, propia], 'socio-1', '2027-01')?.id).toBe('p');
      expect(pickPolicy([general, propia], 'socio-1', '2027-07')?.id).toBe('g');
      expect(pickPolicy([general, propia], 'socio-2', '2027-01')?.id).toBe('g');
      expect(pickPolicy([propia], 'socio-2', '2027-01')).toBeNull();
    });
    it('solo se cruzan las del mismo alcance', () => {
      expect(overlaps(general, propia)).toBe(false);
      expect(overlaps(general, { partnerId: null, validFrom: '2026-06', validTo: null })).toBe(true);
      expect(overlaps(propia, { partnerId: 'socio-1', validFrom: '2027-07', validTo: null })).toBe(false);
    });
  });

  describe('elegibilidad', () => {
    it('primer contrato pago de un socio activo', () => {
      expect(eligibility({ paidPackage: true, previousPaidContracts: 0, partnerActive: true })).toEqual({ ok: true });
    });
    it('no aplica a planes gratis, a clientes con contratos pagos previos ni a socios inactivos', () => {
      expect(eligibility({ paidPackage: false, previousPaidContracts: 0, partnerActive: true }).ok).toBe(false);
      expect(eligibility({ paidPackage: true, previousPaidContracts: 1, partnerActive: true }).ok).toBe(false);
      expect(eligibility({ paidPackage: true, previousPaidContracts: 0, partnerActive: false }).ok).toBe(false);
    });
  });
});

import {
  accrualDecision, clientState, liquidationAmounts, referralOutcome, retentionPercentFor,
} from './partner-commission-rules';

describe('Comisión de socios comerciales: causación y liquidación', () => {
  const base = { currentPeriod: '2027-03', client: 'ACTIVE' as const, firstPaymentDone: false, naturalEndPeriod: null };
  const mensual = (period: string, status = 'SCHEDULED') => ({ period, status, requiresFirstPayment: false });

  it('estado del cliente por sus contratos pagos', () => {
    expect(clientState(['EXPIRED', 'ACTIVE'])).toBe('ACTIVE');
    expect(clientState(['SUSPENDED', 'CANCELLED'])).toBe('SUSPENDED');
    expect(clientState(['CANCELLED'])).toBe('ENDED');
    expect(clientState([])).toBe('ENDED');
  });

  it('pago único: espera el primer pago del cliente', () => {
    const unica = { period: '2026-12', status: 'SCHEDULED', requiresFirstPayment: true };
    expect(accrualDecision({ ...base, installment: unica })).toBe('WAIT');
    expect(accrualDecision({ ...base, installment: unica, firstPaymentDone: true })).toBe('ACCRUE');
    expect(accrualDecision({ ...base, installment: unica, client: 'ENDED' })).toBe('CANCEL');
  });

  it('mensual: se causa cuando el mes terminó y el cliente sigue activo', () => {
    expect(accrualDecision({ ...base, installment: mensual('2027-02') })).toBe('ACCRUE');
    expect(accrualDecision({ ...base, installment: mensual('2027-03') })).toBe('WAIT');
    expect(accrualDecision({ ...base, installment: mensual('2027-05') })).toBe('WAIT');
  });

  it('mensual: suspendido se retiene y al reactivarse se causa', () => {
    expect(accrualDecision({ ...base, client: 'SUSPENDED', installment: mensual('2027-02') })).toBe('HOLD');
    expect(accrualDecision({ ...base, installment: mensual('2027-02', 'HELD') })).toBe('ACCRUE');
  });

  it('mensual: vencido normalmente causa los meses cubiertos; terminado antes de tiempo cancela', () => {
    const vencido = { ...base, client: 'ENDED' as const, currentPeriod: '2027-12', naturalEndPeriod: '2027-12' };
    expect(accrualDecision({ ...vencido, installment: mensual('2027-11') })).toBe('ACCRUE');
    expect(accrualDecision({ ...base, client: 'ENDED', installment: mensual('2027-02') })).toBe('CANCEL');
    expect(accrualDecision({ ...base, client: 'ENDED', installment: mensual('2027-08') })).toBe('CANCEL');
    expect(accrualDecision({ ...vencido, installment: mensual('2027-12') })).toBe('CANCEL');
  });

  it('las cuotas ya causadas o pagadas no se tocan', () => {
    expect(accrualDecision({ ...base, installment: mensual('2027-01', 'ACCRUED') })).toBe('WAIT');
    expect(accrualDecision({ ...base, client: 'ENDED', installment: mensual('2027-01', 'PAID') })).toBe('WAIT');
  });

  it('estado del cliente traído según sus cuotas', () => {
    expect(referralOutcome(['PAID', 'SCHEDULED'])).toBe('ACTIVE');
    expect(referralOutcome(['PAID', 'LIQUIDATED'])).toBe('COMPLETED');
    expect(referralOutcome(['ACCRUED', 'CANCELLED'])).toBe('COMPLETED');
    expect(referralOutcome(['CANCELLED'])).toBe('CANCELLED');
  });

  it('retención y neto de la liquidación', () => {
    expect(retentionPercentFor('J', null)).toBe(11);
    expect(retentionPercentFor('N', undefined)).toBe(10);
    expect(retentionPercentFor('J', 4)).toBe(4);
    expect(liquidationAmounts(64900, 11)).toEqual({ gross: 64900, retention: 7139, net: 57761 });
  });
});
