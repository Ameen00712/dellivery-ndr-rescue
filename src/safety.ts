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

export function maskForLog(value: unknown): string {
  const raw = typeof value === 'string' ? value : value instanceof Error ? value.message : JSON.stringify(value);
  return maskPii(raw || '')
    .replace(/(?:line1|address|landmark)=([^,;}]+)/gi, (match) => `${match.slice(0, match.indexOf('=') + 1)}[REDACTED]`)
    .slice(0, 500);
}
