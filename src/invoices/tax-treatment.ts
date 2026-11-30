/**
 * Tratamiento de IVA de lo que factura CycloNet, por plan (Package.taxTreatment).
 *
 * - GRAVADO: lleva IVA. Se usa la tarifa del parámetro global "iva" del
 *   periodo si está configurado; si no, la general (19 %).
 * - EXCLUIDO: no lleva IVA (p. ej. computación en la nube, art. 476 E.T.).
 *   Aunque el parámetro "iva" esté activo, no se aplica, y la factura lleva
 *   la nota con el fundamento (taxNote).
 * - null (sin definir): como antes, se aplican los parámetros tal cual.
 *
 * Qué plan es gravado o excluido lo define el contador; aquí solo se aplica.
 */
export type TaxTreatment = 'GRAVADO' | 'EXCLUIDO';
export const TAX_TREATMENTS: TaxTreatment[] = ['GRAVADO', 'EXCLUIDO'];
export const IVA_GENERAL = 19;
export const IVA_PARAM_CODE = 'iva';

export interface InvoiceParams {
  values: Record<string, number>;
  operations: Record<string, string>;
  percentages: Record<string, number>;
}

/** Ajusta los parámetros de la factura según el tratamiento de IVA del plan. */
export function aplicarTratamientoIva(treatment: TaxTreatment | null | undefined, params: InvoiceParams, base: number): InvoiceParams {
  const out: InvoiceParams = { values: { ...params.values }, operations: { ...params.operations }, percentages: { ...params.percentages } };
  if (treatment === 'EXCLUIDO') {
    delete out.values[IVA_PARAM_CODE];
    delete out.operations[IVA_PARAM_CODE];
    delete out.percentages[IVA_PARAM_CODE];
  } else if (treatment === 'GRAVADO' && out.values[IVA_PARAM_CODE] === undefined) {
    out.values[IVA_PARAM_CODE] = Math.round(base * IVA_GENERAL) / 100;
    out.operations[IVA_PARAM_CODE] = 'add';
    out.percentages[IVA_PARAM_CODE] = IVA_GENERAL;
  }
  return out;
}

export function normalizarTratamiento(v: unknown): TaxTreatment | null {
  return TAX_TREATMENTS.includes(v as TaxTreatment) ? (v as TaxTreatment) : null;
}
