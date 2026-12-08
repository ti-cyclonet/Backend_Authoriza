/**
 * URL del login de InOut (botón "Ir a InOut" al verificar el correo,
 * recuperación de contraseña, correos de facturación electrónica).
 *
 * InOut vive en app.cyclonet.com.co. El dominio viejo inout.cyclonet.com.co
 * ya no es el de la app, pero el servidor puede tenerlo aún en
 * INOUT_LOGIN_URL (su compose no se sincroniza solo): se corrige aquí.
 */
export const INOUT_APP_ORIGIN = 'https://app.cyclonet.com.co';

export function inoutLoginUrl(fallback = 'http://localhost:4201/login'): string {
  const raw = (process.env.INOUT_LOGIN_URL || '').trim();
  if (!raw) return fallback;
  const fixed = raw.replace(/^https?:\/\/inout\.cyclonet\.com\.co(?=\/|$)/i, INOUT_APP_ORIGIN);
  // Si solo quedó el dominio, el login es /login
  return fixed === INOUT_APP_ORIGIN || fixed === `${INOUT_APP_ORIGIN}/` ? `${INOUT_APP_ORIGIN}/login` : fixed;
}
