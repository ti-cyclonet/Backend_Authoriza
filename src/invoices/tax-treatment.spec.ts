import { aplicarTratamientoIva, normalizarTratamiento } from './tax-treatment';

const conIva = { values: { iva: 190, rete: 40 }, operations: { iva: 'add', rete: 'subtract' }, percentages: { iva: 19, rete: 4 } };
const sinIva = { values: { rete: 40 }, operations: { rete: 'subtract' }, percentages: { rete: 4 } };

describe('tratamiento de IVA por plan', () => {
  it('EXCLUIDO quita el IVA aunque el parámetro esté activo, y deja los demás', () => {
    const r = aplicarTratamientoIva('EXCLUIDO', conIva, 1000);
    expect(r.values).toEqual({ rete: 40 });
    expect(r.operations).toEqual({ rete: 'subtract' });
    expect(r.percentages).toEqual({ rete: 4 });
  });

  it('GRAVADO respeta la tarifa del parámetro si existe', () => {
    expect(aplicarTratamientoIva('GRAVADO', { ...conIva, values: { iva: 50 }, percentages: { iva: 5 } }, 1000).values.iva).toBe(50);
  });

  it('GRAVADO sin parámetro aplica el 19 % sobre la base', () => {
    const r = aplicarTratamientoIva('GRAVADO', sinIva, 65166.67);
    expect(r.values.iva).toBe(12381.67);
    expect(r.operations.iva).toBe('add');
    expect(r.percentages.iva).toBe(19);
  });

  it('sin definir deja todo como estaba', () => {
    expect(aplicarTratamientoIva(null, conIva, 1000)).toEqual(conIva);
    expect(aplicarTratamientoIva(null, sinIva, 1000)).toEqual(sinIva);
  });

  it('no modifica el objeto original', () => {
    aplicarTratamientoIva('EXCLUIDO', conIva, 1000);
    expect(conIva.values.iva).toBe(190);
  });

  it('normaliza valores desconocidos a null', () => {
    expect(normalizarTratamiento('EXCLUIDO')).toBe('EXCLUIDO');
    expect(normalizarTratamiento('')).toBeNull();
    expect(normalizarTratamiento('exento')).toBeNull();
  });
});
