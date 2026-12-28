import {
  isBillingProfileConfigured,
  normalizeBillingProfile,
  prefillFromIssuer,
  profileFromBasicData,
  splitNit,
  splitTwo,
  storedDocumentNumber,
} from './billing-profile';
import { BillingProfileService } from './billing-profile.service';

const EMPRESA = {
  personType: 'J',
  businessName: '  Restaurante  El Faro S.A.S. ',
  documentType: 'NIT',
  documentNumber: '890.903.938',
  checkDigit: 8, // Bancolombia 890.903.938-8
  address: 'Cra 5 # 10-20',
  city: 'Cartagena',
  phone: '300 123 4567',
  billingEmail: 'Facturas@ElFaro.co',
  taxRegime: '48',
  contactName: 'Ana Pérez',
};

describe('Datos de facturación del tenant', () => {
  it('acepta una empresa con NIT y dígito de verificación correctos, y limpia los datos', () => {
    const { errors, value } = normalizeBillingProfile(EMPRESA);
    expect(errors).toEqual([]);
    expect(value).toMatchObject({
      businessName: 'Restaurante El Faro S.A.S.',
      documentNumber: '890903938',
      checkDigit: 8,
      billingEmail: 'facturas@elfaro.co',
      contactName: 'Ana Pérez',
    });
    expect(storedDocumentNumber(value)).toBe('890903938-8');
  });

  it('rechaza un dígito de verificación que no coincide, sin revelar el correcto', () => {
    const { errors } = normalizeBillingProfile({ ...EMPRESA, checkDigit: 3 });
    expect(errors).toEqual(['El dígito de verificación no coincide con el NIT. Revisa el número en tu RUT.']);
  });

  it('toma el dígito de verificación escrito junto al NIT ("901515884-4")', () => {
    const { errors, value } = normalizeBillingProfile({ ...EMPRESA, documentNumber: '800.197.268-4', checkDigit: '' });
    expect(errors).toEqual([]);
    expect(storedDocumentNumber(value)).toBe('800197268-4');
  });

  it('exige el dígito de verificación del NIT', () => {
    const { errors } = normalizeBillingProfile({ ...EMPRESA, checkDigit: null });
    expect(errors).toContain('Escribe el dígito de verificación del NIT.');
  });

  it('una persona jurídica solo se factura con NIT', () => {
    const { errors } = normalizeBillingProfile({ ...EMPRESA, documentType: 'CC', documentNumber: '1047000111' });
    expect(errors).toContain('Una persona jurídica se factura con NIT.');
  });

  it('acepta una persona natural con cédula y descarta el contacto', () => {
    const { errors, value } = normalizeBillingProfile({
      ...EMPRESA, personType: 'N', businessName: '', firstNames: 'Juan Carlos', lastNames: 'Gómez Ruiz',
      documentType: 'CC', documentNumber: '1.047.000.111', checkDigit: null, taxRegime: '49',
    });
    expect(errors).toEqual([]);
    expect(value).toMatchObject({ documentNumber: '1047000111', checkDigit: null, contactName: '', taxRegime: '49' });
    expect(storedDocumentNumber(value)).toBe('1047000111');
  });

  it('lista lo que falta', () => {
    const { errors } = normalizeBillingProfile({});
    expect(errors).toEqual([
      'Indica si eres persona natural o jurídica.',
      'Elige el tipo de documento.',
      'Escribe la dirección.',
      'Escribe la ciudad o municipio.',
      'Escribe un teléfono válido.',
      'Escribe el correo donde quieres recibir las facturas.',
      'Indica si eres responsable de IVA.',
    ]);
  });

  it('separa nombres y NIT', () => {
    expect(splitTwo('Juan  Carlos Andrés')).toEqual(['Juan', 'Carlos Andrés']);
    expect(splitTwo('Ana')).toEqual(['Ana', null]);
    expect(splitNit('901.515.884-4')).toEqual({ number: '901515884', dv: 4 });
    expect(splitNit('901515884')).toEqual({ number: '901515884', dv: null });
  });

  it('arma el formulario con lo que el usuario dio al registrarse', () => {
    const basicData = {
      strPersonType: 'N',
      documentType: { documentType: 'CC' },
      documentNumber: '1047000111',
      naturalPersonData: { firstName: 'Juan', secondName: null, firstSurname: 'Gómez', secondSurname: 'Ruiz', phone: '3001234567' },
    };
    const p = profileFromBasicData(basicData, { strUserName: 'juan@correo.co' });
    expect(p).toMatchObject({
      personType: 'N', firstNames: 'Juan', lastNames: 'Gómez Ruiz', documentType: 'CC',
      documentNumber: '1047000111', phone: '3001234567', billingEmail: 'juan@correo.co', address: '', taxRegime: null,
    });
    expect(isBillingProfileConfigured(basicData)).toBe(false);
  });

  it('lee el NIT guardado con su dígito y los datos de facturación', () => {
    const basicData = {
      strPersonType: 'J',
      documentType: { documentType: 'NIT' },
      documentNumber: '890903938-8',
      billingAddress: 'Cra 5', billingCity: 'Cartagena', billingEmail: 'f@faro.co', taxRegime: '48',
      legalEntityData: { businessName: 'El Faro', contactName: 'Ana', contactEmail: 'ana@faro.co', contactPhone: '3001112233' },
    };
    const p = profileFromBasicData(basicData);
    expect(p).toMatchObject({ documentNumber: '890903938', checkDigit: 8, billingEmail: 'f@faro.co', phone: '3001112233', contactName: 'Ana' });
    expect(isBillingProfileConfigured(basicData)).toBe(true);
  });
});

describe('Datos de facturación desde la facturación electrónica', () => {
  it('solo rellena lo vacío con los datos fiscales del emisor', () => {
    const base = profileFromBasicData({ strPersonType: 'J', legalEntityData: { businessName: 'El Faro', contactPhone: '3001112233', contactEmail: 'ana@faro.co' } });
    const p = prefillFromIssuer(base, { address: 'Cra 5', email: 'fe@faro.co', taxRegime: '48', phone: '6051234567' }, {});
    expect(p).toMatchObject({ address: 'Cra 5', billingEmail: 'fe@faro.co', taxRegime: '48', phone: '3001112233', businessName: 'El Faro' });
  });
});

describe('BillingProfileService', () => {
  const user = { id: 'principal-1', strUserName: 'dueno@faro.co', basicData: null };
  const make = (dependency: any, contratoPropio = false) => {
    const query = jest.fn(async (sql: string) => (/FROM contract/.test(sql) ? (contratoPropio ? [{}] : []) : dependency ? [dependency] : []));
    const users = { findOne: jest.fn().mockResolvedValue(user), manager: { query } };
    return { svc: new BillingProfileService(users as any, { findOne: jest.fn() } as any), users };
  };

  it('si el tenant es un dependiente, lee los datos del usuario principal', async () => {
    const { svc, users } = make({ principalUserId: 'principal-1' });
    const r = await svc.get('dependiente-9');
    expect(users.findOne.mock.calls[0][0].where).toEqual({ id: 'principal-1' });
    expect(r).toMatchObject({ userId: 'principal-1', configured: false, billingEmail: 'dueno@faro.co' });
  });

  it('con contrato propio usa sus datos aunque dependa de otra cuenta', async () => {
    const { svc, users } = make({ principalUserId: 'principal-1' }, true);
    await svc.get('dueno-2');
    expect(users.findOne.mock.calls[0][0].where).toEqual({ id: 'dueno-2' });
  });

  it('no guarda si los datos no son válidos', async () => {
    const { svc, users } = make(null);
    await expect(svc.save('t1', { ...EMPRESA, checkDigit: 1 })).rejects.toThrow('El dígito de verificación no coincide');
    expect(users.findOne).not.toHaveBeenCalled();
  });
});
