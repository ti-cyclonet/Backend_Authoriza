import { nitCheckDigit } from '../einvoicing/dian';

/**
 * Datos de facturación de un cliente de CycloNet (el tenant): con qué nombre,
 * documento, dirección y correo le factura CycloNet. Viven en la identidad
 * central (BasicData + LegalEntityData / NaturalPersonData) — no en una tabla
 * aparte — porque son los mismos datos del titular de la cuenta. Funciones
 * puras (billing-profile.spec.ts); el servicio solo lee y guarda.
 */

/** Documentos que puede usar el titular (códigos de la tabla document_types). */
export const BILLING_DOCUMENT_TYPES = ['NIT', 'CC', 'CE', 'PP'] as const;
export type BillingDocumentType = (typeof BILLING_DOCUMENT_TYPES)[number];

/** '48' responsable de IVA, '49' no responsable (mismos códigos de la DIAN que la facturación electrónica). */
export type TaxRegime = '48' | '49';

export interface BillingProfile {
  personType: 'N' | 'J' | null;
  /** Persona jurídica: razón social. */
  businessName: string;
  /** Persona natural: nombres y apellidos. */
  firstNames: string;
  lastNames: string;
  documentType: BillingDocumentType | null;
  /** Solo los dígitos del documento (sin el dígito de verificación). */
  documentNumber: string;
  /** Dígito de verificación del NIT (null si no es NIT). */
  checkDigit: number | null;
  address: string;
  city: string;
  phone: string;
  billingEmail: string;
  taxRegime: TaxRegime | null;
  contactName: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** "Juan Carlos" → ['Juan', 'Carlos']; "Ana" → ['Ana', null]. */
export function splitTwo(value: string): [string, string | null] {
  const parts = str(value, 200).split(' ').filter(Boolean);
  if (!parts.length) return ['', null];
  return [parts[0], parts.slice(1).join(' ') || null];
}

/** "901515884-4" o "901.515.884-4" → { number: '901515884', dv: 4 }. Sin guion, dv = null. */
export function splitNit(raw: string): { number: string; dv: number | null } {
  const s = String(raw ?? '').trim();
  const m = s.match(/^([\d.\s]+)-\s*(\d)$/);
  if (m) return { number: m[1].replace(/\D/g, ''), dv: Number(m[2]) };
  return { number: s.replace(/\D/g, ''), dv: null };
}

/** Cómo se guarda el NIT en document_number: con su dígito de verificación ("901515884-4"), igual que los seeds. */
export function formatNit(number: string, dv: number): string {
  return `${number}-${dv}`;
}

/**
 * Valida y normaliza lo que envía el tenant. Devuelve los errores en español
 * (vacío = se puede guardar) y el perfil ya limpio.
 */
export function normalizeBillingProfile(input: any): { errors: string[]; value: BillingProfile } {
  const e: string[] = [];
  const personType = input?.personType === 'J' || input?.personType === 'N' ? input.personType : null;
  const documentType = (BILLING_DOCUMENT_TYPES as readonly string[]).includes(String(input?.documentType || '').toUpperCase())
    ? (String(input.documentType).toUpperCase() as BillingDocumentType)
    : null;

  const value: BillingProfile = {
    personType,
    businessName: str(input?.businessName, 200),
    firstNames: str(input?.firstNames, 100),
    lastNames: str(input?.lastNames, 100),
    documentType,
    documentNumber: '',
    checkDigit: null,
    address: str(input?.address, 255),
    city: str(input?.city, 120),
    phone: str(input?.phone, 30),
    billingEmail: str(input?.billingEmail, 255).toLowerCase(),
    taxRegime: input?.taxRegime === '48' || input?.taxRegime === '49' ? input.taxRegime : null,
    contactName: str(input?.contactName, 200),
  };

  if (!personType) e.push('Indica si eres persona natural o jurídica.');
  if (personType === 'J' && !value.businessName) e.push('Escribe la razón social.');
  if (personType === 'N' && (!value.firstNames || !value.lastNames)) e.push('Escribe tus nombres y apellidos.');

  if (!documentType) e.push('Elige el tipo de documento.');
  else if (personType === 'J' && documentType !== 'NIT') e.push('Una persona jurídica se factura con NIT.');

  if (documentType === 'NIT') {
    const { number, dv } = splitNit(String(input?.documentNumber ?? ''));
    const checkDigit = input?.checkDigit === '' || input?.checkDigit == null ? dv : Number(input.checkDigit);
    value.documentNumber = number;
    value.checkDigit = Number.isInteger(checkDigit) ? (checkDigit as number) : null;
    if (number.length < 5 || number.length > 15) e.push('El NIT debe tener entre 5 y 15 dígitos (sin el dígito de verificación).');
    else if (value.checkDigit == null || value.checkDigit < 0 || value.checkDigit > 9) e.push('Escribe el dígito de verificación del NIT.');
    else if (nitCheckDigit(number) !== value.checkDigit) e.push('El dígito de verificación no coincide con el NIT. Revisa el número en tu RUT.');
  } else if (documentType === 'CC') {
    value.documentNumber = String(input?.documentNumber ?? '').replace(/\D/g, '');
    if (value.documentNumber.length < 3 || value.documentNumber.length > 15) e.push('Escribe un número de cédula válido (solo dígitos).');
  } else if (documentType) {
    // CE / pasaporte: pueden llevar letras
    value.documentNumber = String(input?.documentNumber ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 20);
    if (value.documentNumber.length < 3) e.push('Escribe un número de documento válido.');
  }

  if (!value.address) e.push('Escribe la dirección.');
  if (!value.city) e.push('Escribe la ciudad o municipio.');
  if (value.phone.replace(/\D/g, '').length < 7) e.push('Escribe un teléfono válido.');
  if (!EMAIL_RE.test(value.billingEmail)) e.push('Escribe el correo donde quieres recibir las facturas.');
  if (!value.taxRegime) e.push('Indica si eres responsable de IVA.');
  if (personType !== 'J') value.contactName = '';

  return { errors: e, value };
}

/** Lo que se guarda en document_number: el NIT con su dígito de verificación; los demás, tal cual. */
export function storedDocumentNumber(p: BillingProfile): string {
  return p.documentType === 'NIT' && p.checkDigit != null ? formatNit(p.documentNumber, p.checkDigit) : p.documentNumber;
}

/**
 * Perfil a partir de lo que ya tiene la identidad del usuario: si nunca
 * configuró los datos de facturación, el formulario arranca con lo que dio
 * al registrarse (tipo de persona, documento, nombre, teléfono).
 */
export function profileFromBasicData(basicData: any, user?: { strUserName?: string } | null): BillingProfile {
  const legal = basicData?.legalEntityData;
  const natural = basicData?.naturalPersonData;
  const personType = basicData?.strPersonType === 'J' || basicData?.strPersonType === 'N' ? basicData.strPersonType : null;
  const code = String(basicData?.documentType?.documentType || '').toUpperCase();
  const documentType = (BILLING_DOCUMENT_TYPES as readonly string[]).includes(code)
    ? (code as BillingDocumentType)
    : personType === 'J' ? 'NIT' : null;
  let documentNumber = String(basicData?.documentNumber || '');
  let checkDigit: number | null = null;
  if (documentType === 'NIT') {
    const { number, dv } = splitNit(documentNumber);
    documentNumber = number;
    checkDigit = dv;
  }
  const join = (...xs: (string | null | undefined)[]) => xs.filter((x) => x && String(x).trim()).join(' ');
  return {
    personType,
    businessName: legal?.businessName || '',
    firstNames: join(natural?.firstName, natural?.secondName),
    lastNames: join(natural?.firstSurname, natural?.secondSurname),
    documentType,
    documentNumber,
    checkDigit,
    address: basicData?.billingAddress || '',
    city: basicData?.billingCity || '',
    phone: (personType === 'J' ? legal?.contactPhone : natural?.phone) || legal?.contactPhone || natural?.phone || '',
    billingEmail: basicData?.billingEmail || legal?.contactEmail || user?.strUserName || '',
    taxRegime: basicData?.taxRegime === '48' || basicData?.taxRegime === '49' ? basicData.taxRegime : null,
    contactName: legal?.contactName || '',
  };
}

/** ¿El tenant ya guardó sus datos de facturación? (los campos nuevos solo los llena este formulario). */
export function isBillingProfileConfigured(basicData: any): boolean {
  return !!(basicData?.billingAddress && basicData?.billingEmail && basicData?.taxRegime);
}

/**
 * Completa lo que falta del perfil con los datos fiscales que el negocio ya
 * cargó para la facturación electrónica (mismo titular, mismo RUT). Solo
 * rellena vacíos y solo los campos que no salen del registro.
 */
export function prefillFromIssuer(
  p: BillingProfile,
  issuer: { address?: string | null; email?: string | null; taxRegime?: string | null; phone?: string | null },
  basicData?: any,
): BillingProfile {
  return {
    ...p,
    address: p.address || issuer.address || '',
    billingEmail: basicData?.billingEmail || issuer.email || p.billingEmail,
    taxRegime: p.taxRegime || (issuer.taxRegime === '48' || issuer.taxRegime === '49' ? issuer.taxRegime : null),
    phone: p.phone || issuer.phone || '',
  };
}
