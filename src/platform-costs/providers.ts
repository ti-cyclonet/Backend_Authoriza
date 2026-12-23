import { v2 as cloudinary } from 'cloudinary';
import { amzDateNow, signSigV4 } from './aws-sigv4';

export interface AwsDailyCost {
  day: string;
  service: string;
  /** Valor de la etiqueta de aplicación del recurso ('' si no está etiquetado). */
  tag: string;
  amountUsd: number;
}

/** Etiqueta de AWS que identifica la app dueña de un recurso (p. ej. app=Shotra). */
export const AWS_APP_TAG = () => process.env.AWS_COST_APP_TAG || 'app';

/**
 * AWS Cost Explorer: costo diario (UnblendedCost) agrupado por servicio y por
 * la etiqueta de aplicación (AWS_APP_TAG). Para que la etiqueta aparezca debe
 * estar activada como "etiqueta de asignación de costos" en AWS Billing; si no,
 * todo llega sin etiqueta y se reparte por porcentajes como antes.
 * Requiere un usuario IAM con permiso ce:GetCostAndUsage
 * (AWS_COST_ACCESS_KEY_ID / AWS_COST_SECRET_ACCESS_KEY). Cada consulta a
 * Cost Explorer cuesta ~USD 0,01 (agrupar por etiqueta no la encarece).
 */
export async function fetchAwsDailyCosts(from: string, toExclusive: string): Promise<AwsDailyCost[]> {
  const accessKeyId = process.env.AWS_COST_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_COST_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Faltan AWS_COST_ACCESS_KEY_ID / AWS_COST_SECRET_ACCESS_KEY');
  }
  const host = 'ce.us-east-1.amazonaws.com';
  const results: AwsDailyCost[] = [];
  let nextToken: string | undefined;

  do {
    const body = JSON.stringify({
      TimePeriod: { Start: from, End: toExclusive },
      Granularity: 'DAILY',
      Metrics: ['UnblendedCost'],
      GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }, { Type: 'TAG', Key: AWS_APP_TAG() }],
      ...(nextToken ? { NextPageToken: nextToken } : {}),
    });
    const headers = {
      'content-type': 'application/x-amz-json-1.1',
      'x-amz-target': 'AWSInsightsIndexService.GetCostAndUsage',
    };
    const amzDate = amzDateNow();
    const { authorization } = signSigV4({
      method: 'POST', host, path: '/', headers, body,
      region: 'us-east-1', service: 'ce', accessKeyId, secretAccessKey, amzDate,
    });
    const res = await fetch(`https://${host}/`, {
      method: 'POST',
      headers: { ...headers, 'x-amz-date': amzDate, authorization },
      body,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`AWS Cost Explorer ${res.status}: ${data?.message || data?.Message || data?.__type || 'error'}`);

    for (const period of data.ResultsByTime || []) {
      for (const g of period.Groups || []) {
        // La clave de la etiqueta llega como "app$Shotra" ("app$" sin etiqueta)
        const tagKey = String(g.Keys?.[1] || '');
        results.push({
          day: period.TimePeriod.Start,
          service: g.Keys?.[0] || 'Otros',
          tag: tagKey.includes('$') ? tagKey.slice(tagKey.indexOf('$') + 1) : '',
          amountUsd: parseFloat(g.Metrics?.UnblendedCost?.Amount || '0') || 0,
        });
      }
    }
    nextToken = data.NextPageToken;
  } while (nextToken);

  return results;
}

/** Cloudinary Admin API: uso del plan (créditos, almacenamiento, ancho de banda, transformaciones). */
export async function fetchCloudinaryUsage(): Promise<any> {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error('Faltan las credenciales de Cloudinary');
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  return cloudinary.api.usage();
}

const TRM_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';

/** TRM oficial (Superintendencia Financiera, datos abiertos) vigente en `day` (AAAA-MM-DD). */
export async function fetchTrm(day: string): Promise<{ value: number; date: string; until: string }> {
  // Se publica la víspera: se pide la vigente ese día, no la última publicada
  const q = new URLSearchParams({ $where: `vigenciadesde <= '${day}T00:00:00'`, $order: 'vigenciadesde DESC', $limit: '1' });
  const res = await fetch(`${TRM_URL}?${q}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`TRM: HTTP ${res.status}`);
  const [row] = (await res.json()) as any[];
  const value = parseFloat(row?.valor);
  if (!(value > 0)) throw new Error('TRM: sin valor');
  const date = String(row.vigenciadesde || '').slice(0, 10);
  return { value, date, until: String(row.vigenciahasta || date).slice(0, 10) };
}
