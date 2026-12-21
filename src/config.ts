import type { BrandConfig, Lang } from './types';

const ALL_LANGS: Lang[] = ['en', 'hi', 'hinglish', 'ta'];
const ALL_ACTIONS: BrandConfig['allowedActions'] = ['reattempt', 'address_update', 'prepaid', 'rto'];

// Exact brand names come from the pilot pack. Unknown brands use the default.
const BRANDS: Record<string, Partial<BrandConfig>> = {
  Bewakoof: { tone: 'friendly' },
  Mamaearth: { tone: 'friendly' },
  boAt: { tone: 'friendly' },
  Snitch: { tone: 'friendly' },
  'The Souled Store': { tone: 'friendly' },
  'Sugar Cosmetics': { tone: 'friendly' },
  Wakefit: { tone: 'formal' },
  'Bombay Shaving Co': { tone: 'formal' },
  Plum: { tone: 'formal' },
  'Lenskart Lite': { tone: 'formal' },
};

export function getBrandConfig(brand: string, rawOverride?: string): BrandConfig {
  const base: BrandConfig = {
    tone: 'friendly',
    allowedActions: [...ALL_ACTIONS],
    languages: [...ALL_LANGS],
    reminderAfterMinutes: 120,
    ...(BRANDS[brand] || {}),
  };
  if (rawOverride) {
    try {
      const parsed = JSON.parse(rawOverride) as Record<string, Partial<BrandConfig>>;
      const patch = parsed[brand] || parsed.default;
      if (patch) {
        if (patch.tone === 'friendly' || patch.tone === 'formal') base.tone = patch.tone;
        if (Array.isArray(patch.allowedActions)) {
          base.allowedActions = patch.allowedActions.filter((a) => ALL_ACTIONS.includes(a));
        }
        if (Array.isArray(patch.languages)) {
          const langs = patch.languages.filter((l) => ALL_LANGS.includes(l));
          if (langs.length) base.languages = langs;
        }
        if (typeof patch.reminderAfterMinutes === 'number' && patch.reminderAfterMinutes > 0) {
          base.reminderAfterMinutes = patch.reminderAfterMinutes;
        }
      }
    } catch {
      // Bad configuration must never stop rescue work. Fall back to defaults.
    }
  }
  return base;
}

export function chooseLanguage(ndr: { customer: { preferred_language?: string | null }; address: { city: string } }, cfg: BrandConfig): Lang {
  const pref = (ndr.customer.preferred_language || '').toLowerCase();
  const mapped: Lang | null =
    pref === 'hi' || pref === 'hindi' ? 'hi' : pref === 'ta' || pref === 'tamil' ? 'ta' : pref === 'en' || pref === 'english' ? 'en' : pref === 'hinglish' ? 'hinglish' : null;
  const city = (ndr.address.city || '').toLowerCase();
  const cityDefault: Lang = ['chennai', 'coimbatore', 'madurai'].includes(city)
    ? 'ta'
    : ['delhi', 'mumbai', 'pune', 'bengaluru'].includes(city)
      ? 'hinglish'
      : ['lucknow', 'jaipur', 'patna'].includes(city)
        ? 'hi'
        : 'en';
  const wanted = mapped || cityDefault;
  return cfg.languages.includes(wanted) ? wanted : cfg.languages[0] || 'en';
}
