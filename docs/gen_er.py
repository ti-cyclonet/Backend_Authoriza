# Genera el modelo entidad-relacion de Authoriza v2.0 (draw.io) desde lo leido en src/**/*.entity.ts
import sys
from xml.sax.saxutils import escape

OUT = sys.argv[1]

# Paleta (igual a la v1.0)
GREEN = ("#E6F2D5", "#82A35C")   # nucleo
BLUE = ("#A9CCF5", "#4D7FBF")    # catalogos
GREY = ("#5F6B7A", "#3E4650")    # parametros
PURPLE = ("#E1D5E7", "#9673A6")  # datos de persona
ORANGE = ("#FFE0B2", "#E08A00")  # nuevas (cabecera)
LIGHT = ("#F5F5F5", "#9E9E9E")   # no implementadas

# campo: (nombre, tipo, marcas) marcas: P=PK F=FK U=unique N=nullable +=nuevo vs v1.0
E = {}
def ent(key, title, color, x, y, fields, new=False, missing=False, note=None, w=270):
    E[key] = dict(title=title, color=color, x=x, y=y, fields=fields, new=new, missing=missing, note=note, w=w)

# ---------- Parametros y periodos ----------
ent("gp", "global_parameters", GREY, 40, 120, [
    ("id", "uuid", "P"), ("code", "varchar", "U"), ("name", "varchar", ""), ("description", "text", "N"),
    ("dataType", "varchar", ""), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+")])
ent("gpp", "global_parameters_periods", GREY, 360, 120, [
    ("id", "uuid", "P"), ("globalParameterId", "uuid", "F"), ("periodId", "uuid", "F"),
    ("value", "varchar", ""), ("status", "varchar = ACTIVE", ""), ("operationType", "add | subtract", "")],
    new=True, note="Antes relación Global_parameters_periods (idUser, createdDate y modifiedDate ya no existen)")
ent("per", "periods", GREY, 680, 120, [
    ("id", "uuid", "P"), ("name", "varchar", "N"), ("code", "varchar", "UN"), ("startDate", "timestamp", ""),
    ("endDate", "timestamp", "N"), ("status", "ACTIVE | INACTIVE", ""), ("parentPeriodId", "uuid", "FN"),
    ("tenantId", "varchar", "N+"), ("source", "varchar", "N+"), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+")])
ent("cpp", "customer_parameters_periods", GREY, 1000, 120, [
    ("id", "uuid", "P"), ("customerParameterId", "uuid", "F"), ("periodId", "uuid", "F"),
    ("parameterId", "uuid", "+"), ("customerId", "uuid", "+"), ("name", "varchar", "+"), ("value", "varchar", ""),
    ("status", "varchar = INACTIVE", ""), ("startDate", "timestamp", "+"), ("endDate", "timestamp", "+"),
    ("operationType", "varchar = add", ""), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+")],
    new=True, note="Antes relación entre PERIODS y CUSTOMER PARAMETERS")
ent("cp", "customer_parameters", GREY, 1320, 120, [
    ("id", "uuid", "P"), ("tenantId", "varchar", "N+"), ("code", "varchar", ""), ("name", "varchar", ""),
    ("description", "varchar", ""), ("dataType", "varchar", ""), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+")])
ent("gpi", "global_parameters_for_invoices", GREY, 360, 330, [
    ("id", "uuid", "P"), ("globalParameterPeriodId", "uuid", "F"), ("showInDocs", "boolean = true", "")],
    new=True, note="Ya no tiene FK a invoices: la factura guarda los parámetros en invoices.globalParameters (jsonb)")

# ---------- Identidad ----------
ent("doc", "document_types", BLUE, 40, 560, [
    ("id", "uuid", "P"), ("description", "varchar(100)", ""), ("documentType", "varchar(10)", ""),
    ("dtmCreationDate", "timestamp", "+"), ("dtmLatestUpdateDate", "timestamp", "+")])
ent("bd", "basic_data", GREEN, 360, 560, [
    ("id", "uuid", "P"), ("strPersonType", "J | N", ""), ("strStatus", "varchar", ""),
    ("userId", "uuid", "F+"), ("document_type_id", "uuid", "FN+"), ("document_number", "varchar(50)", "N"),
    ("avatar_url", "text", "N+")])
ent("img", "image", GREEN, 40, 760, [
    ("id", "uuid", "P"), ("fileName", "varchar", ""), ("url", "varchar", "+"), ("packageId", "uuid", "FN+"),
    ("basicDataId", "uuid", "FN+"), ("createdAt", "timestamp", "N+")])
ent("npd", "natural_person_data", PURPLE, 360, 790, [
    ("id", "uuid", "P"), ("firstName", "varchar", ""), ("secondName", "varchar", "N"), ("firstSurname", "varchar", ""),
    ("secondSurname", "varchar", "N"), ("birthDate", "date", "N"), ("maritalStatus", "varchar", "N"),
    ("sex", "varchar", "N"), ("phone", "varchar", "N+"), ("basicDataId", "uuid", "F+")])
ent("led", "legal_entity_data", PURPLE, 360, 1050, [
    ("id", "uuid", "P"), ("businessName", "varchar", ""), ("webSite", "varchar", "N"), ("contactName", "varchar(255)", "N"),
    ("contactEmail", "varchar", ""), ("contactPhone", "varchar", ""), ("basicDataId", "uuid", "F+")])
ent("usr", "user", GREEN, 680, 560, [
    ("id", "uuid", "P"), ("strUserName", "varchar", "U"), ("code", "varchar", "UN+"), ("strPassword", "varchar", ""),
    ("mustChangePassword", "boolean = true", "+"), ("lastPasswordChange", "timestamp", "N+"),
    ("strResetTokenHash", "varchar(64)", "N+"), ("dtmResetTokenExpires", "timestamp", "N+"),
    ("verificationCode", "varchar", "N+"), ("isVerified", "boolean = false", "+"),
    ("isAuthorizedSigner", "boolean = false", "+"), ("verificationExpires", "timestamp", "N+"),
    ("strStatus", "enum (ver nota)", ""), ("dtmCreateDate", "timestamp", ""), ("dtmLatestUpdateDate", "timestamp", "+"),
    ("deleted_at", "timestamp", "N+"), ("basicDataId", "uuid", "FN+")],
    note="strStatus: ACTIVE, INACTIVE, UNCONFIRMED, CONFIRMED, EXPIRING, SUSPENDED, DELINQUENT, TEMPORARY, DELETED")
ent("ud", "user_dependencies", GREEN, 680, 1000, [
    ("id", "uuid", "P"), ("principalUserId", "uuid", "F"), ("dependentUserId", "uuid", "F"),
    ("status", "ACTIVE | INACTIVE", ""), ("isAuthorizedSigner", "boolean", ""), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")],
    new=True, note="Reemplaza la auto-relación DependsOn de USERS")
ent("ur", "user_roles", GREEN, 1000, 560, [
    ("id", "uuid", "P"), ("userId", "uuid", "F"), ("roleId", "uuid", "F"), ("contractId", "uuid", "FN"),
    ("status", "ACTIVE | INACTIVE", ""), ("isAuthorizedSigner", "boolean", ""), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")],
    new=True, note="Reemplaza la relación Users_by_rols (ahora el rol se asigna por contrato)")

# ---------- Roles, aplicaciones y menus ----------
ent("rol", "rol", GREEN, 1320, 560, [
    ("id", "uuid", "P"), ("code", "varchar", "UN+"), ("strName", "text", "U"), ("strDescription1", "text", ""),
    ("strDescription2", "text", "N"), ("strApplicationId", "uuid", "F+")])
ent("app", "application", GREEN, 1640, 560, [
    ("id", "uuid", "P"), ("code", "varchar", "UN+"), ("strName", "text", "U"), ("strDescription", "text", "N"),
    ("strUrlImage", "text", ""), ("strSlug", "text", "U"), ("strTags", "text[]", "+")])
ent("rmo", "rol_menuoption", GREEN, 1320, 780, [
    ("id", "int", "P"), ("rolId", "uuid", "F"), ("menuoptionId", "uuid", "F")],
    new=True, note="Reemplaza la relación Rols_by_menuOptions")
ent("mo", "menuoption", GREEN, 1640, 780, [
    ("id", "uuid", "P"), ("strName", "text", "U"), ("strDescription", "text", ""), ("strUrl", "text", "N"),
    ("strIcon", "text", "N"), ("strType", "text", ""), ("ingOrder", "numeric = 0", ""), ("strMPaternId", "uuid", "FN")])

# ---------- Comercial ----------
ent("pkg", "package", GREEN, 1000, 1000, [
    ("id", "uuid", "P"), ("code", "varchar", "UN+"), ("name", "varchar", ""), ("description", "varchar", "N"),
    ("price", "decimal(12,2)", "+"), ("annualPrice", "decimal(12,2)", "N+"), ("isBillable", "boolean = true", "+"),
    ("showInLanding", "boolean = false", "+"), ("displayName", "varchar(100)", "N+"), ("displayOrder", "int = 0", "+"),
    ("isHighlighted", "boolean = false", "+"), ("ctaLabel", "varchar(50)", "N+"), ("ctaType", "varchar(20)", "N+"),
    ("badge", "varchar(50)", "N+"), ("targetApplication", "varchar(50)", "N+")])
ent("cfg", "configuration_package", GREEN, 1320, 1000, [
    ("id", "uuid", "P"), ("price", "decimal", ""), ("totalAccount", "int", ""), ("rolId", "uuid", "F"), ("packageId", "uuid", "F")],
    new=True, note="Antes relación Configuration_package")
ent("ulv", "usage_limit_variables", GREEN, 1640, 1040, [
    ("id", "uuid", "P"), ("variableName", "varchar(50)", ""), ("displayName", "varchar(100)", ""), ("maxValue", "int", ""),
    ("targetApplication", "varchar(50)", ""), ("limitType", "varchar(20) = quantity", ""), ("packageId", "uuid", "F")], new=True)
ent("ctr", "contract", GREEN, 680, 1330, [
    ("id", "uuid", "P"), ("code", "varchar", "UN+"), ("userId", "uuid", "F"), ("packageId", "uuid", "F"),
    ("value", "decimal(12,2)", ""), ("firstInvoiceDiscountPct", "decimal(5,2)", "N+"), ("freeMonthsCredit", "int = 0", "+"),
    ("mode", "MONTHLY | SEMIANNUAL | ANNUAL", ""), ("payday", "int", "N"), ("startDate", "date", ""), ("endDate", "date", "N"),
    ("status", "ContractStatus = PENDING", ""), ("pdfUrl", "text", "N"), ("issuedAt", "timestamp", "N+"),
    ("signedAt", "timestamp", "N+"), ("clientSignedAt", "timestamp", "N+"), ("clientSignedBy", "varchar(255)", "N+"),
    ("clientSignedByUserId", "uuid", "FN+"), ("clientSignedIp", "varchar(50)", "N+"), ("adminSignedAt", "timestamp", "N+"),
    ("adminSignedBy", "varchar(255)", "N+"), ("adminSignedIp", "varchar(50)", "N+"), ("codePrefix", "varchar(3)", "N+"),
    ("businessSector", "varchar(50) = general", "+"), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+"),
    ("deletedAt", "timestamp", "N+")],
    new=True, note="Antes relación Contract entre USERS y PACKAGES. Estados: DRAFT, PENDING, ACTIVE, SUSPENDED, CANCELLED, EXPIRED, TERMINATED, RENEWED, DELETED", w=300)
ent("cad", "contract_addons", GREEN, 1000, 1430, [
    ("id", "uuid", "P"), ("tenantId", "varchar(100)", ""), ("contractId", "uuid", "R"), ("code", "varchar(30) = EINVOICING", ""),
    ("tier", "varchar(20)", ""), ("includedUnits", "int = 0", ""), ("monthlyValue", "decimal(12,2)", "N"),
    ("extraUnitValue", "decimal(12,2)", "N"), ("status", "SOLICITADO | ACTIVO | CANCELADO", ""), ("termsVersion", "varchar(20)", ""),
    ("requestedBy", "varchar(255)", ""), ("requestedAt", "timestamptz", ""), ("requestIp", "varchar(64)", "N"),
    ("activatedAt", "timestamptz", "N"), ("cancelledAt", "timestamptz", "N"), ("notifiedAt", "timestamptz", "N"),
    ("createdAt", "timestamptz", ""), ("updatedAt", "timestamptz", "")], new=True)

# ---------- Facturacion ----------
ent("inv", "invoices", GREEN, 40, 1330, [
    ("id", "serial", "P"), ("code", "varchar", "UN+"), ("value", "decimal(10,2)", ""), ("issueDate", "date", ""),
    ("expirationDate", "date", ""), ("paymentDate", "date", "N"), ("status", "InvoiceStatus = Unconfirmed", ""),
    ("userId", "uuid", "F+"), ("contractId", "uuid", "FN+"), ("periodStart", "date", "N+"), ("periodEnd", "date", "N+"),
    ("concept", "varchar(200)", "N+"), ("isAutoGenerated", "boolean = false", "+"), ("globalParameters", "jsonb", "N+"),
    ("operationTypes", "jsonb", "N+"), ("percentages", "jsonb", "N+"), ("paymentVoucherUrl", "varchar", "N+"),
    ("addonCharges", "jsonb", "N+"), ("paymentReference", "varchar(100)", "N+"), ("paidAmount", "decimal(12,2)", "N+"),
    ("lateFeeAmount", "decimal(12,2)", "N+"), ("lateFeeDays", "int", "N+"), ("lateFeePercentage", "decimal(6,4)", "N+"),
    ("numbering", "jsonb (snapshot)", "N+"), ("rejectionReason", "text", "N+"), ("createdAt", "timestamp", "+"), ("updatedAt", "timestamp", "+")],
    note="Antes relación Invoices_details. Estados: Unconfirmed, Issued, In arrears, Notification1, Notification2, Suspended, Payment Reported, Paid", w=300)
ent("inum", "invoice_numberings", GREEN, 40, 1950, [
    ("id", "uuid", "P"), ("kind", "INTERNA | DIAN", ""), ("prefix", "varchar(4)", ""), ("rangeFrom", "int", ""),
    ("rangeTo", "int", ""), ("nextNumber", "int", ""), ("digitLength", "int = 0", ""), ("resolutionNumber", "varchar(40)", "N"),
    ("resolutionDate", "date", "N"), ("validFrom", "date", "N"), ("validTo", "date", "N"), ("notes", "varchar(200)", "N"),
    ("active", "boolean = false", ""), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")],
    new=True, note="Sin FK: invoices.numbering guarda una copia (snapshot) de la numeración usada")
ent("ec", "entity_codes", BLUE, 380, 1950, [
    ("id", "uuid", "P"), ("entityType", "varchar", "U"), ("prefix", "varchar", ""), ("currentNumber", "int = 0", ""),
    ("digitLength", "int = 5", "")], new=True, note="Consecutivos para los campos code de user, rol, package, contract, invoices…")
ent("eis", "einvoice_issuers", BLUE, 1320, 1430, [
    ("id", "uuid", "P"), ("tenantId", "varchar(100)", "U"), ("idType", "varchar(3)", ""), ("idNumber", "varchar(20)", ""),
    ("checkDigit", "smallint", "N"), ("legalName", "varchar(200)", ""), ("tradeName", "varchar(200)", "N"),
    ("personType", "JURIDICA | NATURAL", ""), ("taxRegime", "48 | 49", ""), ("responsibilities", "jsonb", ""),
    ("ciiu", "varchar(10)", "N"), ("address", "varchar(255)", ""), ("municipalityCode", "varchar(5)", ""),
    ("email", "varchar(255)", ""), ("phone", "varchar(30)", "N"), ("providerIssuerId", "varchar(100)", "N"),
    ("providerName", "varchar(30)", "N"), ("status", "DATOS_INCOMPLETOS | LISTO | HABILITADO", ""),
    ("createdAt", "timestamptz", ""), ("updatedAt", "timestamptz", "")], new=True, w=300)
ent("ere", "einvoice_resolutions", BLUE, 1680, 1430, [
    ("id", "uuid", "P"), ("issuerId", "uuid", "F"), ("docType", "FACTURA | NOTA_CREDITO | NOTA_DEBITO | POS", ""),
    ("resolutionNumber", "varchar(30)", "N"), ("prefix", "varchar(4)", ""), ("rangeFrom", "int", ""), ("rangeTo", "int", ""),
    ("lastNumber", "int = 0", ""), ("validFrom", "date", ""), ("validTo", "date", ""), ("technicalKey", "varchar(100)", "N"),
    ("active", "boolean = true", ""), ("createdAt", "timestamptz", "")], new=True, w=310)
ent("edo", "einvoice_documents", BLUE, 1500, 1940, [
    ("id", "uuid", "P"), ("tenantId", "varchar(100)", ""), ("issuerId", "uuid", "R"), ("sourceApp", "INOUT | AUTHORIZA | FACTONET", ""),
    ("sourceId", "varchar(100)", ""), ("idempotencyKey", "varchar(200)", "U"), ("type", "FACTURA | NOTA_CREDITO | NOTA_DEBITO | POS", ""),
    ("prefix", "varchar(4)", ""), ("number", "int", ""), ("resolutionId", "uuid", "RN"), ("relatedDocumentId", "uuid", "RN"),
    ("issueDate", "timestamptz", ""), ("status", "PENDIENTE | EN_PROCESO | ACEPTADO | RECHAZADO | CONTINGENCIA", ""),
    ("buyer", "jsonb", "N"), ("totals", "jsonb", ""), ("total", "decimal(14,2)", ""), ("extra", "jsonb", "N"),
    ("cufe", "varchar(120)", "N"), ("providerRef", "varchar(100)", "N"), ("qrData", "text", "N"), ("xmlUrl", "text", "N"),
    ("pdfUrl", "text", "N"), ("messages", "jsonb", "N"), ("events", "jsonb", "N"), ("attempts", "smallint = 0", ""),
    ("nextAttemptAt", "timestamptz", "N"), ("createdAt", "timestamptz", ""), ("updatedAt", "timestamptz", "")], new=True, w=330)

# ---------- Soporte, marketing y auditoria ----------
SX, SY = 2080, 120
ent("log", "system_logs", LIGHT, SX, SY, [
    ("id", "uuid", "P"), ("level", "ERROR | WARN | INFO | DEBUG", ""), ("action", "LogAction", ""), ("message", "text", ""),
    ("userId", "uuid", "RN"), ("contractId", "uuid", "RN"), ("metadata", "json", "N"), ("createdAt", "timestamp", "")], new=True)
ent("uc", "user_consents", LIGHT, SX + 320, SY, [
    ("id", "uuid", "P"), ("userId", "uuid", "RN"), ("email", "varchar(255)", ""), ("consentType", "varchar(40)", ""),
    ("documentVersion", "varchar(40)", ""), ("tenantId", "varchar(100)", "N"), ("application", "varchar(50) = Inout", ""),
    ("source", "varchar(50)", ""), ("ipAddress", "varchar(64)", "N"), ("userAgent", "varchar(500)", "N"), ("acceptedAt", "timestamp", "")], new=True)
ent("as", "assistant_sessions", LIGHT, SX, SY + 260, [
    ("id", "uuid", "P"), ("sessionId", "varchar", ""), ("userId", "varchar", "R"), ("currentModule", "varchar", ""),
    ("context", "json", "N"), ("chatHistory", "json", "N"), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")], new=True)
ent("pu", "potential_users", LIGHT, SX + 320, SY + 320, [
    ("id", "serial", "P"), ("email", "varchar", "UN"), ("source_application", "varchar", ""), ("document_type", "varchar", "N"),
    ("name", "varchar", "N"), ("document_number", "varchar", "N"), ("phone", "varchar", "N"), ("address", "varchar", "N"),
    ("source_tenant_id", "varchar", "N"), ("status", "PotentialUserStatus", ""), ("converted_to_user_id", "int", "N"),
    ("created_at", "timestamp", ""), ("updated_at", "timestamp", "")], new=True)
ent("et", "email_templates", LIGHT, SX, SY + 520, [
    ("id", "uuid", "P"), ("code", "varchar(100)", "U"), ("subject", "varchar(200)", ""), ("htmlBody", "text", ""),
    ("isActive", "boolean = true", ""), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")], new=True)
ent("qs", "quoter_settings", LIGHT, SX, SY + 720, [
    ("id", "varchar(20)", "P"), ("data", "jsonb", ""), ("updatedBy", "varchar(255)", "N"), ("updatedAt", "timestamp", "")], new=True)
ent("tst", "testimonials", LIGHT, SX + 320, SY + 640, [
    ("id", "uuid", "P"), ("application", "varchar(30)", ""), ("tenantId", "varchar(100)", ""), ("userId", "varchar(100)", "R"),
    ("authorName", "varchar(120)", ""), ("authorEmail", "varchar(255)", "N"), ("businessName", "varchar(120)", "N"),
    ("city", "varchar(80)", "N"), ("logoUrl", "varchar(500)", "N"), ("rating", "smallint", ""), ("comment", "text", ""),
    ("editedComment", "text", "N"), ("highlights", "jsonb", ""), ("consentPublish", "boolean", ""), ("consentLogo", "boolean", ""),
    ("verified", "boolean = true", ""), ("status", "varchar(12) = PENDIENTE", ""), ("featured", "boolean", ""),
    ("showOn", "jsonb", ""), ("reviewedBy", "varchar(255)", "N"), ("reviewedAt", "timestamp", "N"),
    ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")], new=True)
ent("po", "partner_offers", LIGHT, SX, SY + 900, [
    ("id", "uuid", "P"), ("name", "varchar(80)", ""), ("category", "varchar(30) = otros", ""), ("description", "text", ""),
    ("benefit", "varchar(160)", "N"), ("url", "varchar(1000)", ""), ("logoUrl", "varchar(500)", "N"), ("applications", "jsonb", ""),
    ("placements", "jsonb", ""), ("isAffiliate", "boolean = true", ""), ("active", "boolean = true", ""),
    ("sortOrder", "int = 100", ""), ("createdAt", "timestamp", ""), ("updatedAt", "timestamp", "")], new=True)
ent("pc", "partner_clicks", LIGHT, SX + 320, SY + 1160, [
    ("id", "uuid", "P"), ("offerId", "uuid", "R"), ("application", "varchar(30)", ""), ("tenantId", "varchar(100)", "N"),
    ("placement", "varchar(30) = catalogo", ""), ("createdAt", "timestamp", "")], new=True)
ent("pe", "partner_earnings", LIGHT, SX, SY + 1240, [
    ("id", "uuid", "P"), ("offerId", "uuid", "RN"), ("partnerName", "varchar(80)", ""), ("source", "varchar(20) = referido", ""),
    ("amount", "numeric(14,2)", ""), ("receivedAt", "date", ""), ("tenantId", "varchar(100)", "N"), ("reference", "varchar(120)", "N"),
    ("note", "varchar(500)", "N"), ("createdBy", "varchar(255)", "N"), ("createdAt", "timestamp", "")], new=True)

# ---------- Del modelo v1.0 que NO existen en el codigo ----------
MX, MY = 40, 2420
ent("x_em", "EMAILS (no implementada)", LIGHT, MX + 420, MY + 60, [("ID", "", ""), ("Email", "", ""), ("EmailType", "", "")], missing=True, w=200)
ent("x_ph", "PHONES (no implementada)", LIGHT, MX + 640, MY + 60, [("ID", "", ""), ("PhoneNumber", "", ""), ("PhoneType", "", "")], missing=True, w=200)
ent("x_ci", "CITIES (no implementada)", LIGHT, MX + 860, MY + 60, [("ID", "", ""), ("Name", "", ""), ("Code", "", ""), ("PostalCode", "", "")], missing=True, w=200)
ent("x_co", "COUNTRIES (no implementada)", LIGHT, MX + 1080, MY + 60, [("ID", "", ""), ("Name", "", ""), ("Code", "", "")], missing=True, w=200)

# ---------- Relaciones ----------
# (desde, hasta, card_desde, card_hasta, etiqueta, logica)   card: 1, 01, N, 0N
R = [
    ("gp", "gpp", "1", "0N", "", False), ("per", "gpp", "1", "0N", "", False),
    ("gpp", "gpi", "1", "0N", "", False), ("per", "per", "01", "0N", "ParentPeriod", True),
    ("per", "cpp", "1", "0N", "", False), ("cp", "cpp", "1", "0N", "", False),
    ("doc", "bd", "01", "0N", "", False), ("usr", "bd", "1", "01", "", False),
    ("bd", "npd", "1", "01", "", False), ("bd", "led", "1", "01", "", False),
    ("bd", "img", "01", "0N", "", False), ("pkg", "img", "01", "0N", "PackageImages", False),
    ("usr", "ud", "1", "0N", "principal / dependent", False),
    ("usr", "ur", "1", "0N", "", False), ("rol", "ur", "1", "0N", "", False), ("ctr", "ur", "01", "0N", "", False),
    ("app", "rol", "1", "0N", "", False), ("rol", "rmo", "1", "0N", "", False), ("mo", "rmo", "1", "0N", "", False),
    ("mo", "mo", "01", "0N", "M_Parent", False),
    ("rol", "cfg", "1", "0N", "", False), ("pkg", "cfg", "1", "0N", "", False), ("pkg", "ulv", "1", "0N", "", False),
    ("usr", "ctr", "1", "0N", "", False), ("pkg", "ctr", "1", "0N", "", False),
    ("usr", "inv", "1", "0N", "", False), ("ctr", "inv", "01", "0N", "", False),
    ("ctr", "cad", "1", "0N", "", True),
    ("eis", "ere", "1", "0N", "", False), ("eis", "edo", "1", "0N", "", True), ("ere", "edo", "01", "0N", "", True),
    ("po", "pc", "1", "0N", "", True), ("po", "pe", "01", "0N", "", True),
]

ARROW = {"1": "ERmandOne", "01": "ERzeroToOne", "N": "ERoneToMany", "0N": "ERzeroToMany"}
ROW = 20
HEAD = 30

cells = []
nid = [10]
def new_id():
    nid[0] += 1
    return f"c{nid[0]}"

def row_label(n, t, fl):
    keys = []
    if "P" in fl: keys.append("PK")
    if "F" in fl: keys.append("FK")
    if "R" in fl: keys.append("ref")
    if "U" in fl: keys.append("U")
    k = ",".join(keys)
    nul = "?" if "N" in fl else ""
    return k, f"{n}{nul}", t

for key, e in E.items():
    fill, stroke = e["color"]
    w = e["w"]
    h = HEAD + ROW * len(e["fields"])
    e["id"] = "ent_" + key
    head_font = "#FFFFFF" if e["color"] == GREY else "#1A1A1A"
    if e["missing"]:
        style = (f"swimlane;fontStyle=1;childLayout=stackLayout;horizontal=1;startSize={HEAD};horizontalStack=0;"
                 f"resizeParent=1;resizeParentMax=0;collapsible=0;marginBottom=0;fillColor={fill};strokeColor={stroke};"
                 f"dashed=1;fontColor=#888888;rounded=1;arcSize=6;")
    else:
        sc = ORANGE[1] if e["new"] else stroke
        sw = 3 if e["new"] else 1.5
        style = (f"swimlane;fontStyle=1;childLayout=stackLayout;horizontal=1;startSize={HEAD};horizontalStack=0;"
                 f"resizeParent=1;resizeParentMax=0;collapsible=0;marginBottom=0;fillColor={fill};strokeColor={sc};"
                 f"strokeWidth={sw};fontColor={head_font};swimlaneFillColor=#FFFFFF;rounded=1;arcSize=6;fontSize=12;")
    title = ("★ " if e["new"] else "") + e["title"].upper()
    cells.append(f'<mxCell id="{e["id"]}" value="{escape(title)}" style="{style}" vertex="1" parent="1">'
                 f'<mxGeometry x="{e["x"]}" y="{e["y"]}" width="{w}" height="{h}" as="geometry"/></mxCell>')
    for i, (n, t, fl) in enumerate(e["fields"]):
        k, name, typ = row_label(n, t, fl)
        is_new = "+" in fl
        bg = "#FFF4C2" if is_new else "none"
        fstyle = 1 if ("P" in fl or is_new) else 0
        color = "#888888" if e["missing"] else ("#7A4F00" if is_new else "#1A1A1A")
        under = 4 if "P" in fl else 0
        rid = new_id()
        # tres columnas dentro de la fila: clave | nombre | tipo
        cells.append(f'<mxCell id="{rid}" value="" style="shape=partialRectangle;collapsible=0;dropTarget=0;pointerEvents=0;'
                     f'fillColor={bg};top=0;left=0;bottom={1 if i < len(e["fields"]) - 1 else 0};right=0;strokeColor=#E0E0E0;" '
                     f'vertex="1" parent="{e["id"]}"><mxGeometry y="{HEAD + i * ROW}" width="{w}" height="{ROW}" as="geometry"/></mxCell>')
        cw = [44, int((w - 44) * 0.52), w - 44 - int((w - 44) * 0.52)]
        xs = [0, cw[0], cw[0] + cw[1]]
        vals = [k, name, typ]
        for j in range(3):
            cid = new_id()
            st = (f"text;html=0;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;spacingLeft=4;overflow=hidden;"
                  f"fontSize={10 if j != 1 else 11};fontColor={'#5B7DB1' if j == 0 else ('#666666' if j == 2 and not is_new else color)};"
                  f"fontStyle={(fstyle | under) if j == 1 else (1 if j == 0 else 0)};")
            cells.append(f'<mxCell id="{cid}" value="{escape(vals[j])}" style="{st}" vertex="1" parent="{rid}">'
                         f'<mxGeometry x="{xs[j]}" width="{cw[j]}" height="{ROW}" as="geometry"/></mxCell>')
    if e["note"]:
        cid = new_id()
        cells.append(f'<mxCell id="{cid}" value="{escape(e["note"])}" style="text;html=0;whiteSpace=wrap;fontSize=10;'
                     f'fontStyle=2;fontColor=#7A4F00;align=left;verticalAlign=top;" vertex="1" parent="1">'
                     f'<mxGeometry x="{e["x"]}" y="{e["y"] + h + 2}" width="{w}" height="40" as="geometry"/></mxCell>')

for a, b, ca, cb, lbl, logical in R:
    eid = new_id()
    dash = "dashed=1;dashPattern=6 4;strokeColor=#9E9E9E;" if logical else "strokeColor=#B85450;"
    style = (f"edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;html=0;endArrow={ARROW[cb]};startArrow={ARROW[ca]};"
             f"endFill=0;startFill=0;endSize=10;startSize=10;strokeWidth=1.5;{dash}fontSize=10;fontColor=#7A4F00;labelBackgroundColor=#FFFFFF;")
    if a == b:
        style += "exitX=1;exitY=0.25;entryX=1;entryY=0.6;"
    cells.append(f'<mxCell id="{eid}" value="{escape(lbl)}" style="{style}" edge="1" parent="1" source="ent_{a}" target="ent_{b}">'
                 f'<mxGeometry relative="1" as="geometry"/></mxCell>')

# Zonas (rotulos)
zones = [("PARÁMETROS Y PERIODOS", 20, 80), ("IDENTIDAD, USUARIOS, ROLES Y APLICACIONES", 20, 520),
         ("CONTRATOS Y FACTURACIÓN", 20, 1290), ("SOPORTE, MARKETING Y AUDITORÍA (sin FK a otras tablas)", SX - 20, 80),
         ("DEL MODELO v1.0 QUE NO EXISTEN EN EL CÓDIGO", MX - 20, MY)]
for text, x, y in zones:
    cid = new_id()
    cells.append(f'<mxCell id="{cid}" value="{escape(text)}" style="text;fontSize=16;fontStyle=1;fontColor=#3E4650;align=left;" '
                 f'vertex="1" parent="1"><mxGeometry x="{x}" y="{y}" width="900" height="30" as="geometry"/></mxCell>')

# Nota sobre lo no implementado
cid = new_id()
cells.append(f'<mxCell id="{cid}" value="{escape("En la v1.0 estaban EMAILS, PHONES, CITIES, COUNTRIES, la relación Address (BASIC DATA–CITIES) y CusParams_for_invoices. En el código no hay tablas para ellas: el teléfono vive en natural_person_data.phone / legal_entity_data.contactPhone, el correo en legal_entity_data.contactEmail y el municipio solo en einvoice_issuers.municipalityCode.")}" '
             f'style="text;whiteSpace=wrap;fontSize=11;fontColor=#555555;align=left;verticalAlign=top;" vertex="1" parent="1">'
             f'<mxGeometry x="{MX}" y="{MY + 40}" width="380" height="120" as="geometry"/></mxCell>')

# Titulo y leyenda
cells.append('<mxCell id="title" value="AUTHORIZA SCHEMA&#10;ENTITY RELATIONSHIP MODEL" style="rounded=0;whiteSpace=wrap;fontSize=18;fontStyle=1;'
             'fillColor=#E6F2D5;strokeColor=#82A35C;fontColor=#2E4A12;" vertex="1" parent="1"><mxGeometry x="40" y="10" width="360" height="52" as="geometry"/></mxCell>')
cells.append('<mxCell id="ver" value="Versión 2.0 · 29/11/2026 · generado desde src/**/*.entity.ts (master f7f5c1f)" style="text;fontSize=11;fontColor=#555555;align=left;" '
             'vertex="1" parent="1"><mxGeometry x="410" y="22" width="560" height="30" as="geometry"/></mxCell>')
legend = ("LEYENDA&#10;"
          "★ y borde naranja = entidad que no estaba en la v1.0 (o que antes era una relación)&#10;"
          "Fila amarilla = campo que no estaba en la v1.0&#10;"
          "PK = llave primaria · FK = llave foránea con @ManyToOne/@OneToOne · ref = id sin FK declarada (relación lógica)&#10;"
          "U = único · campo? = nullable · tipo = valor → valor por defecto&#10;"
          "Línea roja = FK real · línea gris punteada = relación lógica (sin constraint)")
cells.append(f'<mxCell id="legend" value="{legend}" style="rounded=1;whiteSpace=wrap;fontSize=11;align=left;verticalAlign=top;spacing=10;'
             f'fillColor=#DAE8FC;strokeColor=#6C8EBF;arcSize=4;" vertex="1" parent="1"><mxGeometry x="1000" y="2260" width="0" height="0" as="geometry"/></mxCell>')
# reubicar leyenda arriba a la derecha del titulo
cells[-1] = cells[-1].replace('x="1000" y="2260" width="0" height="0"', 'x="2080" y="1700" width="620" height="120"')

xml = ('<mxfile host="drawio"><diagram id="authoriza-er" name="Authoriza ER v2.0">'
       '<mxGraphModel dx="1600" dy="1000" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" '
       'page="0" pageScale="1" pageWidth="2800" pageHeight="2600" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
       + "".join(cells) + '</root></mxGraphModel></diagram></mxfile>')
open(OUT, "w", encoding="utf-8").write(xml)
print("entidades:", len(E), "relaciones:", len(R))
