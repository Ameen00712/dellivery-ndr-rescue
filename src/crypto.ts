// Encryption helpers for secrets at rest and constant-time credential checks.
// Tenant API keys are stored in D1 as AES-GCM ciphertext: enc:v1:<iv>:<ciphertext>.

const ENC_PREFIX = 'enc:v1:';

function bytesToB64u(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`dellivery-tenant-key-v1:${secret}`));
  return crypto.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export function isEncryptedSecret(stored: string): boolean {
  return String(stored || '').startsWith(ENC_PREFIX);
}

export async function encryptSecret(plain: string, secret: string): Promise<string> {
  const value = String(plain || '');
  if (!value) throw new Error('No secret value to encrypt');
  if (!secret) throw new Error('Credential encryption secret is not configured');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(secret);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(value) as unknown as BufferSource,
  );
  return `${ENC_PREFIX}${bytesToB64u(iv)}:${bytesToB64u(new Uint8Array(ciphertext))}`;
}

// Returns null when an encrypted value cannot be decrypted (wrong or missing secret).
// Legacy plaintext rows are returned unchanged so existing tenants keep working.
export async function decryptSecret(stored: string, secret: string): Promise<string | null> {
  const raw = String(stored || '');
  if (!raw) return null;
  if (!isEncryptedSecret(raw)) return raw;
  if (!secret) return null;
  const parts = raw.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = b64uToBytes(parts[2]);
    const ciphertext = b64uToBytes(parts[3]);
    const key = await aesKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export interface DecryptedSecret {
  value: string;
  source: 'current' | 'previous' | 'plaintext';
}

// Decrypt with the current key first, then any previous keys kept during a rotation.
// Returns null only when no configured key can read the stored value.
export async function decryptSecretWithFallback(
  stored: string,
  current: string,
  previous: string[] = [],
): Promise<DecryptedSecret | null> {
  const raw = String(stored || '');
  if (!raw) return null;
  if (!isEncryptedSecret(raw)) return { value: raw, source: 'plaintext' };
  const now = await decryptSecret(raw, current);
  if (now !== null) return { value: now, source: 'current' };
  for (const old of previous) {
    if (!old || old === current) continue;
    const value = await decryptSecret(raw, old);
    if (value !== null) return { value, source: 'previous' };
  }
  return null;
}

// Compare credentials through fixed-length digests so timing does not leak the value.
export async function safeEqual(provided: string, expected: string): Promise<boolean> {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}
