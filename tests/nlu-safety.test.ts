import { describe, expect, test } from 'bun:test';
import { allTemplates, t } from '../src/i18n';
import { detectLanguage, isStop, parseAddress, parseReschedule, pincodeFromText } from '../src/nlu';
import { maskForLog, maskForModel, maskName, maskPhone, maskPii } from '../src/safety';

describe('PII masking', () => {
  test('masks phone numbers and email addresses', () => {
    const out = maskPii('Call 9876543210 or +91 98765 43210 or write to asha.rao@example.com');
    expect(out).not.toContain('9876543210');
    expect(out).not.toContain('98765 43210');
    expect(out).not.toContain('asha.rao@example.com');
    expect(out).toContain('[PHONE]');
    expect(out).toContain('[EMAIL]');
  });

  test('masks the customer first name for model input', () => {
    const out = maskForModel('Asha Rao called from 9876543210 about Asha', 'Asha Rao');
    expect(out).toBe('[NAME] Rao called from [PHONE] about [NAME]');
  });

  test('maskName handles regex special characters', () => {
    expect(maskName('Hi A.B, welcome', 'A.B')).toBe('Hi [NAME], welcome');
  });

  test('log masking removes phone, email and address values', () => {
    const out = maskForLog(new Error('failed for asha@example.com 9876543210 line1=12 Main Street, pincode=560038'));
    expect(out).not.toContain('asha@example.com');
    expect(out).not.toContain('9876543210');
    expect(out).not.toContain('12 Main Street');
    expect(out).toContain('line1=[REDACTED]');
  });

  test('phone masking keeps only the last four digits', () => {
    expect(maskPhone('+91 98765 43210')).toBe('••••••3210');
    expect(maskPhone('')).toBe('');
  });
});

describe('language and STOP', () => {
  test('detects Hinglish, Hindi and Tamil from an English chat', () => {
    expect(detectLanguage('Haan chahiye, kal subah aa jao bhaiya', 'en')).toBe('hinglish');
    expect(detectLanguage('कल सुबह आ जाइए, पता ठीक है', 'en')).toBe('hi');
    expect(detectLanguage('ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', 'en')).toBe('ta');
  });

  test('STOP variants are detected in all four languages', () => {
    for (const text of [
      'STOP',
      'stop please',
      'Unsubscribe',
      'Mujhe message mat bhejo',
      'मुझे मैसेज मत भेजो',
      'मैसेज बंद करो',
      'தொடர்பு கொள்ளாதீர்கள்',
      'மெசேஜ் அனுப்பாதீர்கள்',
    ]) {
      expect(isStop(text)).toBe(true);
    }
  });

  test('ordinary complaints are not treated as STOP', () => {
    for (const text of ['You people are useless, stop wasting my time', 'Stop the delivery for now, call me later', 'Please stop by tomorrow evening']) {
      expect(isStop(text)).toBe(false);
    }
  });
});

describe('date parsing', () => {
  const MONDAY = '2026-12-21';
  const SATURDAY = '2026-12-26';

  test('accepts today to 3 days ahead with slots', () => {
    expect(parseReschedule('Today evening works', MONDAY)).toMatchObject({ dayOffset: 0, slot: 'evening', tooFar: false });
    expect(parseReschedule('Tomorrow morning please', MONDAY)).toMatchObject({ dayOffset: 1, slot: 'morning' });
    expect(parseReschedule('day after tomorrow afternoon', MONDAY)).toMatchObject({ dayOffset: 2, slot: 'afternoon' });
    expect(parseReschedule('in 3 days evening', MONDAY)).toMatchObject({ dayOffset: 3, slot: 'evening' });
    expect(parseReschedule('2026-12-24 morning', MONDAY)).toMatchObject({ dayOffset: 3, slot: 'morning' });
  });

  test('rejects past dates and dates beyond 3 days', () => {
    expect(parseReschedule('Yesterday evening', MONDAY)).toMatchObject({ askedPast: true, dayOffset: null });
    expect(parseReschedule('In 4 days morning', MONDAY)).toMatchObject({ tooFar: true, dayOffset: null });
    expect(parseReschedule('Next week morning', MONDAY)).toMatchObject({ tooFar: true, dayOffset: null });
    expect(parseReschedule('2026-12-27 morning', MONDAY)).toMatchObject({ tooFar: true, dayOffset: null });
  });

  test('moves a Sunday request to Monday when that is still inside the window', () => {
    // Saturday: tomorrow is Sunday, so move to Monday (2 days ahead).
    expect(parseReschedule('Tomorrow morning', SATURDAY)).toMatchObject({ dayOffset: 2, date: '2026-12-28', sundayMoved: true });
    // Friday: Sunday is 2 days ahead, so move to Monday (3 days ahead).
    const friday = '2026-12-25';
    expect(parseReschedule('Day after tomorrow evening', friday)).toMatchObject({ dayOffset: 3, date: '2026-12-28', sundayMoved: true });
    // Saturday + "day after tomorrow" is Monday already; no move needed.
    expect(parseReschedule('Day after tomorrow evening', SATURDAY)).toMatchObject({ dayOffset: 2, date: '2026-12-28', sundayMoved: false });
  });

  test('parses Hinglish, Hindi and Tamil day and slot words', () => {
    expect(parseReschedule('parso shaam mein aa jao', MONDAY)).toMatchObject({ dayOffset: 2, slot: 'evening' });
    expect(parseReschedule('कल दोपहर में आ जाइए', MONDAY)).toMatchObject({ dayOffset: 1, slot: 'afternoon' });
    expect(parseReschedule('நாளை மறுநாள் மாலை வாருங்கள்', MONDAY)).toMatchObject({ dayOffset: 2, slot: 'evening' });
    expect(parseReschedule('நாளை காலை வாருங்கள்', MONDAY)).toMatchObject({ dayOffset: 1, slot: 'morning' });
  });
});

describe('address parsing', () => {
  test('extracts line1, landmark and pincode from each language', () => {
    const en = parseAddress('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038');
    expect(en.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(en.landmark).toBe('SBI ATM');
    expect(pincodeFromText('The address is wrong. It is Flat 302, pincode 560038')).toBe('560038');

    const hi = parseAddress('Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010');
    expect(hi.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(hi.landmark).toBe('Reliance Fresh');

    const ta = parseAddress('முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020');
    expect(ta.line1).toBe('B-17, Green Park Extension');
    expect(ta.landmark).toBe('Hanuman temple');
  });

  test('keeps short pincodes for the agent to reject', () => {
    const addr = parseAddress('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102');
    expect(String(addr.pincodeRaw)).toBe('41102');
    expect(addr.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(addr.landmark).toBe('SBI ATM');
  });
});

describe('template safety', () => {
  test('no template promises a refund, discount or free delivery', () => {
    const all = allTemplates().join('\n').toLowerCase();
    const banned = [
      'we will refund',
      "we'll refund",
      'will be refunded',
      'refund milega',
      'refund kar dunga',
      'refund kar denge',
      'discount denge',
      'discount milega',
      'free delivery karenge',
      'free delivery milegi',
      'रिफंड मिलेगा',
      'छूट देंगे',
      'मुफ्त डिलीवरी करेंगे',
      'பணத்தைத் திருப்பித் தருவோம்',
      'தள்ளுபடி தருவோம்',
      'இலவச டெலிவரி செய்வோம்',
    ];
    for (const phrase of banned) expect(all).not.toContain(phrase);
  });

  test('every template exists in all four languages', () => {
    for (const lang of ['en', 'hi', 'hinglish', 'ta'] as const) {
      for (const key of ['open_CUSTOMER_NOT_REACHABLE', 'open_ADDRESS_ISSUE', 'open_CUSTOMER_REFUSED', 'open_FUTURE_DELIVERY_REQUESTED', 'open_COD_NOT_READY', 'reminder', 'no_promise', 'opt_out', 'handoff', 'write_failed']) {
        const text = t(key, lang, { name: 'Asha', brand: 'boAt', cod: '₹499', pin: '560038', date: '22 Dec', slot: 'morning', min: '21 Dec', max: '24 Dec', link: 'https://x', line1: 'A', landmark: 'B', city: 'C' });
        expect(text.length).toBeGreaterThan(10);
        expect(text).not.toContain('{');
        expect(text).not.toContain('}');
      }
    }
  });
});
