export interface SanitizeResult {
  cleaned: string;
  redactedCount: number;
}

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const CI_PHONE_RE = /(?:\+?\s*225[\s.-]*)?(?:0[157](?:[\s.-]*\d{2}){4})\b/g;
const INTL_PHONE_RE = /\+\d{1,3}(?:[\s.-]*\d{2,4}){3,5}\b/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const API_KEY_RE = /\b(AIza[0-9A-Za-z_-]{16,}|sk-[A-Za-z0-9_-]{12,}|sntrys_[A-Za-z0-9_-]{12,})\b/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const QUERY_SECRET_RE = /([?&](?:token|key|secret|password|email|phone|authorization)=)[^&\s]+/gi;
const NAMED_PERSON_PHRASE_RE =
  /\b(?:client|nom|customer|tél|tel|téléphone|adresse|address|email|utilisateur|user)\s*[:=]\s*[^\n,;]{2,60}/gi;

const BLOCKED_METADATA_KEYS = new Set([
  'email',
  'user_email',
  'owner_email',
  'cashier_email',
  'phone',
  'customer_phone',
  'customer_name',
  'full_name',
  'name',
  'address',
  'delivery_address',
  'password',
  'token',
  'authorization',
  'secret',
  'ip',
]);

export function sanitizeTelemetryText(input: string): SanitizeResult {
  if (!input) return {cleaned: '', redactedCount: 0};
  let count = 0;
  let out = String(input);

  const replaceCount = (re: RegExp, replacement: string) => {
    out = out.replace(re, () => {
      count += 1;
      return replacement;
    });
  };

  replaceCount(BEARER_RE, 'Bearer [JETON_MASQUÉ]');
  replaceCount(JWT_RE, '[JWT_MASQUÉ]');
  replaceCount(API_KEY_RE, '[CLÉ_MASQUÉE]');
  replaceCount(QUERY_SECRET_RE, '$1[MASQUÉ]');
  replaceCount(EMAIL_RE, '[EMAIL_MASQUÉ]');
  replaceCount(CI_PHONE_RE, '[TÉLÉPHONE_MASQUÉ]');
  replaceCount(INTL_PHONE_RE, '[TÉLÉPHONE_MASQUÉ]');
  replaceCount(IPV4_RE, '[IP_MASQUÉE]');
  replaceCount(NAMED_PERSON_PHRASE_RE, '[DONNÉE_PERSONNELLE_MASQUÉE]');

  return {cleaned: out, redactedCount: count};
}

export function sanitizeRouteForTelemetry(route: string): string {
  const base = String(route || '/').split('?')[0].split('#')[0] || '/';
  // Collapse specific entity IDs so routes never leak customer or order references
  const parts = base.split('/').filter(Boolean).map((seg) => {
    if (/^(cust|sale|prod|drv|del|sup|dep|err|bkprun|ue)-[a-z0-9-]+$/i.test(seg) || /^\d{4,}$/.test(seg)) {
      return ':id';
    }
    return sanitizeTelemetryText(seg).cleaned;
  });
  return '/' + parts.join('/');
}

export function sanitizeTelemetryObject(
  input: Record<string, unknown> | undefined | null,
): {cleaned: Record<string, string | number | boolean>; redactedCount: number} {
  const cleaned: Record<string, string | number | boolean> = {};
  let redactedCount = 0;
  if (!input || typeof input !== 'object') {
    return {cleaned, redactedCount};
  }
  for (const [k, v] of Object.entries(input)) {
    const keyLower = k.trim().toLowerCase();
    if (BLOCKED_METADATA_KEYS.has(keyLower)) {
      redactedCount += 1;
      continue;
    }
    if (typeof v === 'number' && Number.isFinite(v)) {
      cleaned[k] = v;
    } else if (typeof v === 'boolean') {
      cleaned[k] = v;
    } else if (typeof v === 'string') {
      const res = sanitizeTelemetryText(v.slice(0, 120));
      redactedCount += res.redactedCount;
      cleaned[k] = res.cleaned;
    }
  }
  return {cleaned, redactedCount};
}
