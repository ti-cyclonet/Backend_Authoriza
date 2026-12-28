import { normalizeInstallationCode } from './license-format';

/** El código de instalación es base32 de Crockford: 16 caracteres sin I, L, O, U. */
export function validInstallationCode(code: string): string | null {
  const n = normalizeInstallationCode(code);
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(n) ? n : null;
}

/** "7K2MQX9D4HVAR8TN" → "7K2M-QX9D-4HVA-R8TN", como lo muestra la instalación. */
export const prettyInstallationCode = (n: string) => n.match(/.{4}/g)!.join('-');

export const INVALID_INSTALLATION_CODE =
  'El código de instalación no es válido: son 16 caracteres, como 7K2M-QX9D-4HVA-R8TN.';
