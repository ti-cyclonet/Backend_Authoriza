/**
 * Correo al cliente con el enlace del instalador de InOut en sitio (prueba de
 * 30 días). Maquetado con tablas y estilos en línea para que se vea bien en
 * Gmail, Outlook y el celular. Todo lo que viene de formularios se escapa.
 */

export interface InstallerEmailData {
  customerName: string;
  contactName?: string | null;
  url: string;
  signatureUrl?: string | null;
  urlExpiresAt: Date | string;
  version: string;
  bytes?: number;
  sha256?: string;
  /** Nota personal del administrador, al inicio del correo. */
  note?: string | null;
  /** Nombre del adjunto del instructivo, si va. */
  instructivo?: string | null;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Solo enlaces https se vuelven clicables (los de S3 lo son). */
const safeUrl = (u: unknown) => (/^https:\/\/\S+$/i.test(String(u || '')) ? String(u) : '#');

const ORANGE = '#ff7a1a';
const NAVY = '#0b1630';
const BLUE = '#2f7bff';
const INK = '#1f2937';
const MUTED = '#6b7280';

export function installerEmailSubject(customerName: string): string {
  return `Tu instalador de InOut en sitio · ${String(customerName || '').replace(/[\r\n]+/g, ' ').slice(0, 120)}`;
}

export function installerEmailHtml(d: InstallerEmailData): string {
  const vence = new Date(d.urlExpiresAt).toLocaleString('es-CO', {
    timeZone: 'America/Bogota', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
  });
  const saludo = esc((d.contactName || '').trim().split(/\s+/)[0] || d.customerName);
  const mb = d.bytes ? `${Math.round(d.bytes / 1024 / 1024)} MB` : '';
  const nota = (d.note || '').trim();

  const paso = (n: number, titulo: string, texto: string) => `
    <tr>
      <td valign="top" style="padding:0 14px 16px 0;width:34px;">
        <div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${n === 1 ? ORANGE : '#eef2ff'};color:${n === 1 ? '#ffffff' : BLUE};font:700 14px Arial,sans-serif;text-align:center;">${n}</div>
      </td>
      <td valign="top" style="padding:0 0 16px;font:14px/1.55 Arial,sans-serif;color:${INK};">
        <strong>${titulo}</strong><br><span style="color:${MUTED};">${texto}</span>
      </td>
    </tr>`;

  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tu instalador de InOut en sitio</title></head>
<body style="margin:0;padding:0;background:#f1f4f9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 6px 24px rgba(11,22,48,.08);">

  <!-- Encabezado -->
  <tr><td style="background:${NAVY};background-image:linear-gradient(135deg,${NAVY} 0%,#13306b 70%,${BLUE} 130%);padding:30px 32px 26px;">
    <div style="font:800 13px Arial,sans-serif;letter-spacing:.14em;color:${ORANGE};text-transform:uppercase;">InOut en sitio · prueba de 30 días</div>
    <div style="font:800 26px/1.25 Arial,sans-serif;color:#ffffff;margin-top:8px;">Tu instalador está listo</div>
    <div style="font:15px/1.5 Arial,sans-serif;color:#c7d4f3;margin-top:6px;">${esc(d.customerName)}</div>
  </td></tr>

  <!-- Saludo -->
  <tr><td style="padding:28px 32px 6px;font:15px/1.6 Arial,sans-serif;color:${INK};">
    <p style="margin:0 0 12px;">Hola, ${saludo}:</p>
    ${nota ? `<p style="margin:0 0 12px;">${esc(nota).replace(/\n/g, '<br>')}</p>` : ''}
    <p style="margin:0;">Gracias por querer probar <strong>InOut en el servidor de tu empresa</strong>. Aquí tienes el paquete de instalación${d.instructivo ? ' y, adjunto, el instructivo paso a paso' : ''}.</p>
  </td></tr>

  <!-- Descarga -->
  <tr><td style="padding:22px 32px 8px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff7f0;border:1px solid #ffd9bd;border-radius:12px;">
      <tr><td style="padding:20px 22px;font:14px/1.55 Arial,sans-serif;color:${INK};">
        <div style="font-weight:700;font-size:15px;">InOut en sitio ${esc(d.version)}${mb ? ` <span style="font-weight:400;color:${MUTED};">· ${esc(mb)}</span>` : ''}</div>
        <div style="color:${MUTED};margin:4px 0 16px;">El enlace es personal y vence el <strong style="color:${INK};">${esc(vence)}</strong>. Si vence, pídenos otro.</div>
        <a href="${esc(safeUrl(d.url))}" style="display:inline-block;background:${ORANGE};color:#ffffff;text-decoration:none;font:700 15px Arial,sans-serif;padding:13px 26px;border-radius:10px;">Descargar el instalador</a>
        ${d.signatureUrl ? `<div style="margin-top:14px;">Descarga también su firma: <a href="${esc(safeUrl(d.signatureUrl))}" style="color:${BLUE};">archivo .firma</a>. El instalador la usa para comprobar que el paquete es de CycloNet y no fue modificado.</div>` : ''}
      </td></tr>
    </table>
  </td></tr>

  <!-- Pasos -->
  <tr><td style="padding:22px 32px 4px;">
    <div style="font:700 16px Arial,sans-serif;color:${INK};margin-bottom:14px;">Cómo sigue</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${paso(1, 'Descarga el paquete y su firma', 'Cópialos al servidor Linux con Docker donde va a quedar InOut (2 vCPU, 4 GB de RAM y 20 GB libres).')}
      ${paso(2, 'Instala', 'Sigue el instructivo: descomprime, configura la dirección y ejecuta <code style="background:#f3f4f6;padding:1px 5px;border-radius:4px;">sh scripts/instalar.sh</code>. Al terminar te muestra el <strong>código de la instalación</strong> (por ejemplo 7K2M-QX9D-4HVA-R8TN).')}
      ${paso(3, 'Envíanos ese código', 'Responde a este correo con el código. Con él emitimos tu licencia.')}
      ${paso(4, 'Instala tu licencia de prueba', '30 días con todas las funciones, solo para ese servidor. Se instala en InOut › Licencia o con <code style="background:#f3f4f6;padding:1px 5px;border-radius:4px;">sh scripts/licencia.sh</code>.')}
    </table>
  </td></tr>

  ${d.sha256 ? `<!-- Verificación -->
  <tr><td style="padding:0 32px 8px;font:12px/1.5 Arial,sans-serif;color:${MUTED};">
    Huella SHA-256 del paquete, por si quieres verificarlo: <span style="font-family:Consolas,monospace;word-break:break-all;color:${INK};">${esc(d.sha256)}</span>
  </td></tr>` : ''}

  <!-- Ayuda -->
  <tr><td style="padding:18px 32px 28px;font:14px/1.6 Arial,sans-serif;color:${INK};">
    ¿Dudas con la instalación? Responde a este correo o escríbenos por
    <a href="https://wa.me/573144144986" style="color:${BLUE};">WhatsApp</a>.
  </td></tr>

  <!-- Pie -->
  <tr><td style="background:#f8fafc;border-top:1px solid #e5e7eb;padding:16px 32px;font:12px/1.5 Arial,sans-serif;color:${MUTED};text-align:center;">
    <strong style="color:${INK};">InOut</strong> · Inventario, producción, ventas y domicilios<br>
    CycloNet S.A.S. · Turbaco, Bolívar · <a href="https://cyclonet.com.co/inout/" style="color:${MUTED};">cyclonet.com.co/inout</a>
  </td></tr>

</table>
</td></tr>
</table>
</body></html>`;
}
