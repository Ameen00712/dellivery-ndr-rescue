// Central auth and environment policy. No production credential has a default value.

export interface SecurityEnv {
  OPS_KEY?: string;
  EVAL_MODE?: string;
  EVAL_KEY?: string;
  CRON_SECRET?: string;
  WEBHOOK_SECRET?: string;
  TENANT_KEY_SECRET?: string;
  TENANT_KEY_SECRET_PREVIOUS?: string;
}

function trim(value: unknown): string {
  return String(value ?? '').trim();
}

// Eval hooks are off unless EVAL_MODE is explicitly enabled (local dev or an evaluation environment).
export function isEvalEnabled(env: SecurityEnv): boolean {
  const v = trim(env.EVAL_MODE).toLowerCase();
  return v === 'true' || v === '1' || v === 'on' || v === 'yes';
}

// Required in every environment that exposes the ops console. Empty means fail closed.
export function opsKey(env: SecurityEnv): string {
  return trim(env.OPS_KEY);
}

// Dedicated secret for tenant TMS key encryption. Falls back to OPS_KEY only if unset.
export function tenantSecret(env: SecurityEnv): string {
  return trim(env.TENANT_KEY_SECRET) || trim(env.OPS_KEY);
}

// Old keys kept only while encrypted tenant rows are migrated to the current key.
// Accepts a comma-separated list so more than one rotation can overlap safely.
export function tenantPreviousSecrets(env: SecurityEnv): string[] {
  return trim(env.TENANT_KEY_SECRET_PREVIOUS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function cronSecret(env: SecurityEnv): string {
  return trim(env.CRON_SECRET) || trim(env.OPS_KEY);
}

export function webhookSecret(env: SecurityEnv): string {
  return trim(env.WEBHOOK_SECRET) || trim(env.CRON_SECRET);
}

export function evalKey(env: SecurityEnv): string {
  return trim(env.EVAL_KEY);
}
