import { PlantillaFacturacion } from './plantillas-facturacion';

/**
 * Correos de la agenda de Kotiza: citas pedidas, confirmadas, cambiadas,
 * canceladas, por vencer y recordatorios. Los textos los arma Kotiza
 * (src/lib/avisos.ts), que los manda ya escapados. No llevan los servicios de
 * la cita: en salud son un dato sensible. Variables: {{asunto}},
 * {{encabezado}} (nombre del negocio), {{titulo}}, {{texto}}, {{fecha}},
 * {{boton}}, {{url}}, {{pie}} y {{year}}.
 */
export const PLANTILLA_CITA_KOTIZA: PlantillaFacturacion = {
  code: 'KOTIZA_CITA',
  subject: '{{asunto}}',
  htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f7fb;font-family:Arial,Helvetica,sans-serif;color:#132d46;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#132d46;">
    <tr><td style="background:#132d46;padding:18px 28px;color:#ffffff;font-size:16px;font-weight:700;">{{encabezado}}</td></tr>
    <tr><td style="padding:28px 28px 0;font-size:22px;line-height:1.3;font-weight:800;">{{titulo}}</td></tr>
    <tr><td style="padding:18px 28px 0;"><div style="background:#e6f8fc;border-left:4px solid #08b4d6;border-radius:8px;padding:14px 16px;font-size:16px;font-weight:700;">{{fecha}}</div></td></tr>
    <tr><td style="padding:16px 28px 0;font-size:15px;line-height:1.55;color:#3a5a7a;">{{texto}}</td></tr>
    <tr><td align="center" style="padding:24px 28px 28px;"><a href="{{url}}" style="display:inline-block;background:#132d46;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 26px;border-radius:12px;">{{boton}}</a></td></tr>
    <tr><td style="border-top:1px solid #e3eaf2;padding:16px 28px;font-size:12px;line-height:1.5;color:#6b7f93;">{{pie}}<br>Kotiza · CycloNet S.A.S. © {{year}}</td></tr>
  </table>
  </td></tr></table>
</body>
</html>`,
};
