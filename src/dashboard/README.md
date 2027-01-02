# Dashboard API

## Descripción
Módulo que proporciona endpoints para obtener estadísticas del sistema para mostrar en el dashboard del frontend.

## Endpoints

### GET /dashboard/stats
Obtiene estadísticas generales del sistema.

**Autenticación:** Requerida (JWT)

**Respuesta:**
```json
{
  "users": {
    "total": 150,
    "active": 120,
    "inactive": 20,
    "unconfirmed": 10,
    "byRole": [
      { "role": "ADMIN", "count": 5 },
      { "role": "USER", "count": 145 }
    ]
  },
  "invoices": {
    "total": 500,
    "totalValue": 125000.50,
    "paid": 400,
    "pending": 80,
    "overdue": 20,
    "byStatus": [
      { "status": "Paid", "count": 400, "value": 100000.00 },
      { "status": "Issued", "count": 80, "value": 20000.50 }
    ],
    "monthlyRevenue": [
      { "month": "2024-01", "revenue": 15000.00 },
      { "month": "2023-12", "revenue": 18000.00 }
    ]
  },
  "contracts": {
    "total": 200,
    "active": 180,
    "expired": 15,
    "byStatus": [
      { "status": "ACTIVE", "count": 180 },
      { "status": "EXPIRED", "count": 15 }
    ]
  },
  "lastUpdated": "2024-01-15T10:30:00Z"
}
```

### GET /dashboard/ecosystem
Uso y salud de cada app, clientes en riesgo, conversión de gratis a pago y movimiento del ingreso mensual.

**Autenticación:** solo adminAuthoriza (JWT)

- **Uso:** pregunta a cada app `GET /api/internal/metrics` con `x-internal-key` (InOut, Kiri, Shotra, Magenta y Kotiza; FactoNet solo se revisa que responda). Se guarda 5 minutos. Si una app falla, las demás se muestran igual.
- **Direcciones:** `INOUT_API_URL`, `FACTONET_API_URL`, `KIRI_API_URL`, `SHOTRA_API_URL`, `MAGENTA_API_URL` y `KOTIZA_API_URL`; sin ellas, en producción usa el nombre del contenedor (`http://cyclonet-<app>-api:<puerto>`).
- **Despliegues:** última ejecución de `deploy.yml` en `master`, según GitHub Actions. Se guarda 20 minutos.
- **Ingreso:** se compara con el cierre del mes anterior (`contract_monthly_snapshots`, se guarda cada noche a las 11:55 p. m. y al arrancar).
- **Conversión:** usa los contratos y, si el plan cambió sobre el mismo contrato, `contract_plan_changes`.

### GET /dashboard/invoices/stats
Obtiene estadísticas de facturas filtradas por rango de fechas.

**Autenticación:** Requerida (JWT)

**Parámetros de consulta:**
- `startDate` (opcional): Fecha de inicio (formato: YYYY-MM-DD)
- `endDate` (opcional): Fecha de fin (formato: YYYY-MM-DD)

**Ejemplo:** `/dashboard/invoices/stats?startDate=2024-01-01&endDate=2024-01-31`

### Actividad del inicio (`timeline` en GET /dashboard/overview)
Línea de tiempo de 30 días armada con los datos del negocio (pagos, facturas, contratos, firmas, cambios de plan, registros y solicitudes), no solo con `system_logs`. Registro, contrato y firma de corrido son una sola línea; la facturación de un día (3 o más) y los clientes de una tienda en el mismo día se resumen; los accesos van uno por persona y día. El registro guarda hasta 500 accesos y 500 eventos de lo demás, con cupos separados.

### GET /dashboard/recent-activity
Obtiene actividad reciente del sistema (últimos 5 registros de cada entidad).

**Autenticación:** Requerida (JWT)

**Respuesta:**
```json
{
  "recentUsers": [
    {
      "id": "uuid",
      "username": "user@example.com",
      "role": "USER",
      "status": "ACTIVE",
      "createdAt": "2024-01-15T10:30:00Z"
    }
  ],
  "recentInvoices": [
    {
      "id": 123,
      "value": 1500.00,
      "status": "Paid",
      "user": "user@example.com",
      "createdAt": "2024-01-15T10:30:00Z"
    }
  ],
  "recentContracts": [
    {
      "id": "uuid",
      "value": 5000.00,
      "status": "ACTIVE",
      "user": "user@example.com",
      "createdAt": "2024-01-15T10:30:00Z"
    }
  ]
}
```

## Seguridad
- Todos los endpoints requieren autenticación JWT
- El token debe enviarse en el header `Authorization: Bearer <token>`
- Los endpoints están protegidos por el guard `JwtAuthGuard`

## Uso en el Frontend
```typescript
// Obtener estadísticas generales
const stats = await fetch('/api/dashboard/stats', {
  headers: {
    'Authorization': `Bearer ${token}`
  }
}).then(res => res.json());

// Obtener estadísticas de facturas por rango de fechas
const invoiceStats = await fetch('/api/dashboard/invoices/stats?startDate=2024-01-01&endDate=2024-01-31', {
  headers: {
    'Authorization': `Bearer ${token}`
  }
}).then(res => res.json());
```