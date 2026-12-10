/**
 * Apps por comisión del ecosistema (sin planes): al registrarse, el usuario
 * recibe un contrato de uso de la app (ver usage-contracts.ts) con su rol
 * ligado a él, usa la app completa y paga comisión desde el primer trabajo.
 *
 * Shotra le habla al usuario de tú; Magenta, siempre de usted (ver su guía de marca).
 *
 * Kotiza (cotizador para negocios) usa el mismo acceso base: contrato de uso de
 * valor 0 con userKotiza ligado a él. Sus planes, cuando existan, se facturan
 * ligados a ese contrato y se pagan en FactoNet. Le habla al usuario de tú.
 */
export type BaseApp = 'Shotra' | 'Magenta' | 'Kotiza';

export interface AppRegistrationInput {
  email: string;
  password: string;
  firstName: string;
  secondName?: string;
  firstSurname: string;
  secondSurname?: string;
  documentType?: string;
  documentNumber?: string;
  phone: string;
  birthdate?: string;
  gender?: string;
  civilStatus?: string;
}

interface BaseAppConfig {
  /** Rol de la app, ligado al contrato de uso. */
  baseRole: string;
  /** Paquete del contrato de uso; las facturas de comisión van ligadas a ese contrato. */
  usagePackage: string;
  /** Paquete gratuito antiguo cuyo contrato también cuenta como acceso base (solo Shotra). */
  legacyFreePackage: string | null;
  verificationTemplate: string;
  verifyPath: string;
  registerSource: string;
  activateSource: string;
  text: {
    required: string;
    underage: string;
    accountExists: string;
    pendingResent: string;
    enabledExisting: string;
    documentTaken: (type: string, number: string) => string;
    registered: string;
    userNotFound: string;
    badCode: string;
    expiredCode: string;
    verified: string;
    verifiedButBlocked: string;
    credentialsRequired: string;
    badCredentials: string;
    /** Activación con la cuenta sin verificar: se reenvió el enlace. */
    verificationResent: string;
    activated: string;
    accountInactive: string;
    blocked: string;
  };
}

export const BASE_APPS: Record<BaseApp, BaseAppConfig> = {
  Shotra: {
    baseRole: 'userShotra',
    usagePackage: 'SHOTRA COMISIONES',
    legacyFreePackage: 'SHOTRA FREE',
    verificationTemplate: 'SHOTRA_VERIFICATION',
    verifyPath: 'verify-shotra',
    registerSource: 'SHOTRA_REGISTER',
    activateSource: 'SHOTRA_ACTIVATE',
    text: {
      required: 'Nombre, apellido, teléfono, email y contraseña son obligatorios.',
      underage: 'Debes ser mayor de 18 años para registrarte en SHOTRA.',
      accountExists: 'Ya existe una cuenta CycloNet con este correo. Inicia sesión en Shotra con esa contraseña para activar tu acceso.',
      pendingResent: 'Ya tienes una cuenta pendiente de verificar. Te reenviamos el correo.',
      enabledExisting: 'Tu cuenta ya está verificada. Se habilitó el acceso a Shotra.',
      documentTaken: (type, number) => `El documento ${type} ${number} ya está registrado.`,
      registered: 'Registro exitoso. Revisa tu correo para verificar tu cuenta.',
      userNotFound: 'Usuario no encontrado',
      badCode: 'Código de verificación inválido.',
      expiredCode: 'El código ha expirado. Solicita uno nuevo.',
      verified: '¡Cuenta verificada! Ya puedes acceder a Shotra.',
      verifiedButBlocked: 'Cuenta verificada, pero tu acceso a Shotra está suspendido. Escríbenos para revisarlo.',
      credentialsRequired: 'Correo y contraseña son obligatorios.',
      badCredentials: 'Correo o contraseña incorrectos.',
      verificationResent: 'Tu correo aún no está verificado. Te enviamos un enlace nuevo: ábrelo y vuelve a ingresar.',
      activated: 'Se activó Shotra en tu cuenta CycloNet.',
      accountInactive: 'Tu cuenta CycloNet no está activa. Escríbenos para revisarla.',
      blocked: 'Tu acceso a Shotra está suspendido. Escríbenos para revisarlo.',
    },
  },
  Magenta: {
    baseRole: 'tecnicoMagenta',
    usagePackage: 'MAGENTA COMISIONES',
    legacyFreePackage: null,
    verificationTemplate: 'MAGENTA_VERIFICATION',
    verifyPath: 'verify-magenta',
    registerSource: 'MAGENTA_REGISTER',
    activateSource: 'MAGENTA_ACTIVATE',
    text: {
      required: 'Nombre, apellido, teléfono, correo y contraseña son obligatorios.',
      underage: 'Debe ser mayor de 18 años para registrarse en Magenta.',
      accountExists: 'Ya existe una cuenta CycloNet con este correo. Inicie sesión en Magenta con esa contraseña para activar su acceso.',
      pendingResent: 'Ya tiene una cuenta pendiente de verificar. Le reenviamos el correo.',
      enabledExisting: 'Su cuenta ya está verificada. Se habilitó el acceso a Magenta.',
      documentTaken: (type, number) => `El documento ${type} ${number} ya está registrado.`,
      registered: 'Registro exitoso. Revise su correo para verificar su cuenta.',
      userNotFound: 'Usuario no encontrado.',
      badCode: 'El código de verificación no es válido.',
      expiredCode: 'El código venció. Solicite uno nuevo.',
      verified: '¡Cuenta verificada! Ya puede entrar a Magenta.',
      verifiedButBlocked: 'Cuenta verificada, pero su acceso a Magenta está suspendido. Escríbanos para revisarlo.',
      credentialsRequired: 'El correo y la contraseña son obligatorios.',
      badCredentials: 'Correo o contraseña incorrectos.',
      verificationResent: 'Su correo aún no está verificado. Le enviamos un enlace nuevo: ábralo y vuelva a ingresar.',
      activated: 'Se activó Magenta en su cuenta CycloNet.',
      accountInactive: 'Su cuenta CycloNet no está activa. Escríbanos para revisarla.',
      blocked: 'Su acceso a Magenta está suspendido. Escríbanos para revisarlo.',
    },
  },
  Kotiza: {
    baseRole: 'userKotiza',
    usagePackage: 'KOTIZA BASE',
    legacyFreePackage: null,
    verificationTemplate: 'KOTIZA_VERIFICATION',
    verifyPath: 'verify-kotiza',
    registerSource: 'KOTIZA_REGISTER',
    activateSource: 'KOTIZA_ACTIVATE',
    text: {
      required: 'Nombre, apellido, teléfono, correo y contraseña son obligatorios.',
      underage: 'Debes ser mayor de 18 años para registrarte en Kotiza.',
      accountExists: 'Ya existe una cuenta CycloNet con este correo. Inicia sesión en Kotiza con esa contraseña para activar tu acceso.',
      pendingResent: 'Ya tienes una cuenta pendiente de verificar. Te reenviamos el correo.',
      enabledExisting: 'Tu cuenta ya está verificada. Se habilitó el acceso a Kotiza.',
      documentTaken: (type, number) => `El documento ${type} ${number} ya está registrado.`,
      registered: 'Registro exitoso. Revisa tu correo para verificar tu cuenta.',
      userNotFound: 'Usuario no encontrado.',
      badCode: 'El código de verificación no es válido.',
      expiredCode: 'El código venció. Solicita uno nuevo.',
      verified: '¡Cuenta verificada! Ya puedes entrar a Kotiza.',
      verifiedButBlocked: 'Cuenta verificada, pero tu acceso a Kotiza está suspendido. Escríbenos para revisarlo.',
      credentialsRequired: 'El correo y la contraseña son obligatorios.',
      badCredentials: 'Correo o contraseña incorrectos.',
      verificationResent: 'Tu correo aún no está verificado. Te enviamos un enlace nuevo: ábrelo y vuelve a ingresar.',
      activated: 'Se activó Kotiza en tu cuenta CycloNet.',
      accountInactive: 'Tu cuenta CycloNet no está activa. Escríbenos para revisarla.',
      blocked: 'Tu acceso a Kotiza está suspendido. Escríbenos para revisarlo.',
    },
  },
};