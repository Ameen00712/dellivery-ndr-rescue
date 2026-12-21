// PII tools. No third-party model ever receives raw phone, email, name or address.
export function maskPii(text: string): string {
  return String(text || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[EMAIL]')
    .replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g, '[PHONE]')
    .replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]\d{5}(?!\d)/g, '[PHONE]')
    .replace(/(?<!\d)0\d{2,4}[\s-]\d{6,8}(?!\d)/g, '[PHONE]');
}

export function maskName(text: string, name?: string): string {
  if (!name) return text;
  const first = String(name).trim().split(/\s+/)[0];
  if (first.length < 2) return text;
  return text.replace(new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '[NAME]');
}

export function maskForModel(text: string, name?: string): string {
  return maskName(maskPii(text), name);
}

export function maskPhone(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return `••••••${digits.slice(-4)}`;
}

// Remove credentials and auth headers from any log line or error message.
export function maskSecrets(text: string): string {
  return String(text || '')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\b(x-ops-key|x-cron-secret|x-eval-key|x-webhook-secret|authorization)\b\s*[:=]\s*[^\s,;}]+/gi, (_m, h) => `${h}: [REDACTED]`)
    .replace(
      /((?:api[_-]?key|tms[_-]?api[_-]?key|ops[_-]?key|cron[_-]?secret|webhook[_-]?secret|eval[_-]?key|access[_-]?token|token|secret|password)["']?\s*[:=]\s*["']?)([^\s,;}"']+)/gi,
      '$1[REDACTED]',
    )
    .replace(/\b(?:tms|sk|pk)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
}

export function maskForLog(value: unknown): string {
  const raw = typeof value === 'string' ? value : value instanceof Error ? value.message : JSON.stringify(value);
  return maskSecrets(maskPii(raw || ''))
    .replace(/(?:line1|address|landmark)=([^,;}]+)/gi, (match) => `${match.slice(0, match.indexOf('=') + 1)}[REDACTED]`)
    .slice(0, 500);
}
