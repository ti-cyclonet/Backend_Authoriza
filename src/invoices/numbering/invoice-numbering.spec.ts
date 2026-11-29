import { bloqueoParaEmitir, hoyBogota, problemasDeNumeracion } from './invoice-numbering.service';
import { formatInvoiceCode } from './invoice-numbering.entity';

describe('numeración de facturas', () => {
  it('formatea con y sin ceros a la izquierda', () => {
    expect(formatInvoiceCode('DF', 1, 5)).toBe('DF00001');
    expect(formatInvoiceCode('FE', 1, 0)).toBe('FE1');
    expect(formatInvoiceCode('', 990000001, 0)).toBe('990000001');
  });

  it('una interna válida no tiene problemas', () => {
    expect(problemasDeNumeracion({ kind: 'INTERNA', prefix: 'CC', rangeFrom: 1, rangeTo: 99999 })).toEqual([]);
  });

  it('rango al revés y próximo número fuera del rango', () => {
    const p = problemasDeNumeracion({ kind: 'INTERNA', rangeFrom: 10, rangeTo: 5, nextNumber: 20 });
    expect(p.join(' ')).toContain('mayor o igual');
    expect(p.join(' ')).toContain('dentro del rango');
  });

  it('DIAN exige resolución, fecha y vigencia', () => {
    const p = problemasDeNumeracion({ kind: 'DIAN', prefix: 'FE', rangeFrom: 1, rangeTo: 1000 });
    expect(p).toHaveLength(3);
    expect(problemasDeNumeracion({
      kind: 'DIAN', prefix: 'FE', rangeFrom: 1, rangeTo: 1000,
      resolutionNumber: '18764000000001', resolutionDate: '2027-01-10', validFrom: '2027-01-10', validTo: '2029-01-10',
    })).toEqual([]);
  });

  it('no deja emitir con el rango agotado ni fuera de la vigencia DIAN', () => {
    const dian = { kind: 'DIAN' as const, nextNumber: 5, rangeTo: 10, validFrom: '2027-01-10', validTo: '2029-01-10' };
    expect(bloqueoParaEmitir(dian, '2027-06-01')).toBeNull();
    expect(bloqueoParaEmitir(dian, '2027-01-09')).toContain('todavía no está vigente');
    expect(bloqueoParaEmitir(dian, '2029-01-11')).toContain('vencida');
    expect(bloqueoParaEmitir({ ...dian, nextNumber: 11 }, '2027-06-01')).toContain('agotó');
    // La interna no tiene vigencia
    expect(bloqueoParaEmitir({ kind: 'INTERNA', nextNumber: 1, rangeTo: 10, validFrom: null, validTo: null }, '2030-01-01')).toBeNull();
  });

  it('la fecha de hoy es la de Bogotá', () => {
    // 2026-12-01 03:00 UTC todavía es 30 de noviembre en Colombia
    expect(hoyBogota(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11-30');
  });
});
