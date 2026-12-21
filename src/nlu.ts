import type { Lang, Slot } from './types';

export const DAY_MS = 86_400_000;

export function norm(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[।;]/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function istToday(now = Date.now()): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function dayDiff(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
}

export function weekdayOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

// ---------- Safety / flow gates ----------

const STOP_EXACT = /^(stop|unsubscribe|opt[\s-]?out|stop please|please stop)[\s.!]*$/i;
const STOP_PATTERNS = [
  /\bstop\b.{0,30}\b(?:band|bhej\w*|karo|kijiye|sending|messaging|messages?)\b/,
  /\bmessages?\s+(?:band|mat|na|nahi|nahin)\b/,
  /\b(?:mujhe|humko|humein)\s+(?:message|msg|sms)s?\s+(?:mat|na|nahi|nahin)\b/,
  /\b(?:message|msg|sms)s?\s+(?:mat|na)\s+(?:bhej\w*|karo|kijiye)\b/,
  /\bband\s+karo\b.{0,20}\b(?:message|msg|sms)\b/,
  /\b(?:message|msg|sms)s?\s+band\b/,
  /(?:मुझे\s+)?(?:मैसेज|संदेश|message)\s*(?:मत|ना|बंद|बन्द)/,
  /(?:मैसेज|संदेश).{0,20}(?:बंद|बन्द)\s*(?:करो|कीजिए|करें)?/,
  /मुझे\s+(?:मत|न)\s+(?:लिखो|भेजो|भेजिए)/,
  /(?:நிறுத்து|நிறுத்துங்கள்|செய்தி.{0,20}அனுப்பாதீர்கள்|மெசேஜ்.{0,20}(?:அனுப்பாதீர்கள்|வேண்டாம்)|தொடர்பு கொள்ளாதீர்கள்)/,
];

export function isStop(text: string): boolean {
  const t = norm(text);
  return STOP_EXACT.test(t) || STOP_PATTERNS.some((r) => r.test(t));
}

const AFFIRM_HINT = /^(?:yes|yeah|yep|yup|ok|okay|correct|confirm|sure|haan|han|ha|ji|sahi|theek|thik|chalega|bilkul|हाँ|हां|जी|सही|ठीक|बिल्कुल|ஆம்|ஆமாம்|சரி|ஓகே)(?![a-z])/i;
const AFFIRM_TOKENS = new Set([
  'yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'correct', 'confirm', 'confirmed', 'sure', 'haan', 'han', 'ha', 'haa', 'ji', 'sahi', 'theek', 'thik', 'chalega', 'bilkul',
  'हाँ', 'हां', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'है', 'हैं', 'था', 'थी', 'ஆம்', 'ஆமாம்', 'சரி', 'ஓகே', 'ஓ', 'okey',
  'please', 'pls', 'bhai', 'bhaiya', 'bro', 'sahab', 'sir', 'hai', 'hain', 'it', 'is', 'that', 'this', 'right', 'done', 'go', 'ahead',
  'kar', 'karo', 'kijiye', 'do', 'dijiye', 'bhej', 'bhejo', 'chahiye', 'chaiye', 'chahta', 'chahti', 'want', 'need', 'i', 'we', 'வேண்டும்', 'चाहिए', 'कर', 'दो', 'भेज', 'भेजो', 'भेजिए',
]);

const DENY_EXACT = /^(no|nope|nahi|nahin|nai|na|galat|wrong|not correct|mat karo|don't|do not|cancel|नहीं|नही|गलत|मत करो|இல்லை|தவறு|வேண்டாம்|no thanks|no thank you|not now)(?:\s+(?:thanks|thank you|ji|bhai|bhaiya|sorry|please))*[\s.!]*$/i;

export function isShortAffirm(text: string): boolean {
  const t = norm(text).replace(/[.,!?;:()"'-]/g, ' ');
  if (!AFFIRM_HINT.test(t.trim())) return false;
  const toks = t.split(/\s+/).filter(Boolean);
  if (!toks.length || toks.length > 7) return false;
  return toks.every((w) => AFFIRM_TOKENS.has(w));
}

export function isShortDeny(text: string): boolean {
  return DENY_EXACT.test(norm(text).replace(/[.,!?;:()"']/g, ' ').replace(/\s+/g, ' '));
}

// ---------- Language detection ----------

const ROMAN_HINDI = new Set([
  'hai', 'hain', 'nahi', 'nahin', 'kya', 'kyun', 'kyu', 'kal', 'parso', 'aaj', 'subah', 'shaam', 'sham', 'dopahar', 'dopehar',
  'chahiye', 'chaiye', 'karo', 'kar', 'karna', 'bhej', 'bhejo', 'bhejna', 'bhejein', 'bhejdo', 'dijiye', 'theek', 'thik', 'aap', 'tum', 'mera', 'meri', 'mujhe', 'hum', 'humko',
  'mein', 'me', 'ko', 'ka', 'ki', 'ke', 'se', 'hoon', 'hu', 'tha', 'thi', 'bhaiya', 'bhai', 'wapas', 'haan', 'han', 'galat', 'paas', 'aana', 'aao', 'jao', 'jao', 'kijiye',
  'baad', 'abhi', 'paisa', 'paise', 'cash', 'ghar', 'pe', 'par', 'kyunki', 'toh', 'to', 'batao', 'batayein', 'samne', 'bagal', 'kareeb', 'nazdeek', 'mat', 'band', 'vaapas', 'vapas',
  'bhool', 'gaya', 'gayi', 'raha', 'rahi', 'rahe', 'hoga', 'hogi', 'karna', 'karni', 'de', 'do', 'dena', 'lena', 'lunga', 'legi', 'lekin', 'parso', 'bata', 'bataiye', 'kripya',
]);

export function detectLanguage(text: string, current: Lang): Lang {
  const raw = String(text || '');
  const t = norm(raw);
  if (/[\u0B80-\u0BFF]/.test(t)) return 'ta';
  if (/[\u0900-\u097F]/.test(t)) return 'hi';
  const words = t.match(/[a-z]+/g) || [];
  if (!words.length) return current;

  // A short pincode correction keeps the current language, e.g. "Sorry, 400021 hai".
  const hasPinLike = /(?<!\d)\d{4,7}(?!\d)/.test(t);
  const hasAddressWords = /\b(address|flat|house|plot|building|lane|colony|nagar|street|road|near|landmark|sector)\b/.test(t);
  if (hasPinLike && words.length <= 5 && !hasAddressWords) return current;

  if (isStop(raw) || isShortAffirm(raw) || isShortDeny(raw)) return current;

  const hindiWords = words.filter((w) => ROMAN_HINDI.has(w));
  const uniqueHindi = new Set(hindiWords).size;
  if (uniqueHindi >= 2) return 'hinglish';
  if (uniqueHindi >= 1 && current === 'hinglish' && words.length >= 2) return 'hinglish';
  if (words.length >= 3) return 'en';
  if (words.length === 2 && uniqueHindi === 0 && current === 'en') return 'en';
  return current;
}

// ---------- Abuse, no-promise, small talk ----------

const ABUSE = [
  /\b(?:idiot|idiots|stupid|useless|shut up|f+u+c+k+|bastard|asshole|bloody|go to hell|worst (?:company|service|brand|people|support)|waste of time|wasting my time|harass\w*|nonsense company|damn you)\b/,
  /\b(?:pagal|paagal|bewakoof|bewakoof|bakwas|bekaar|bekar|gadha|gadhe|kutta|kutte|kutte|chutiya|chutiy[ae]|madarchod|bhosdi\w*|bhenchod|bevda|harami|kamina|kamine|dimag mat|dimaag mat|dimag khao|dimaag khao|pareshan mat|pareshan kyun|tang mat|tang na karo|baar baar message|bar bar message)\b/,
  /बेकार|बेवकूफ|पागल|बकवास|गधे|कुत्ते|चूतिया|मादरचोद|भोसड़ी|हरामी|कमीना|दिमाग मत|परेशान मत|परेशान क्यों|तंग मत|बार बार मैसेज|बार-बार मैसेज/,
  /பயனற்ற|முட்டாள்|அறிவற்ற|கேவலமான|தொல்லை செய்யாதீர்கள்|தொல்லை கொடுக்காதீர்கள்|நாய்|கழுதை|மோசமான நிறுவனம்|நரகத்திற்கு|உருப்படாத/,
];

export function isAbuse(text: string): boolean {
  const t = norm(text);
  return ABUSE.some((r) => r.test(t));
}

const NO_PROMISE = [
  /\b(?:discount|refund|refunded|free delivery|free mein|free me|money back|cashback|coupon|offer do|offer dikhao|kam price|low price|less price|half price|concession|\d{1,2}\s*%\s*(?:off|discount)|extra \d{1,2}%|price kam|kam karo|kuch kam)\b/,
  /छूट|डिस्काउंट|रिफंड|रिफ़ंड|मुफ्त|मुफ़्त|पैसे वापस|कुछ कम|कीमत कम|ऑफर दो/,
  /தள்ளுபடி|ரீஃபண்ட்|ரிபண்ட்|பணத்தைத் திருப்பி|பணம் திருப்பி|இலவசம்|இலவச|குறைவான விலை|விலை குறை|சலுகை/,
];

export function asksForPromise(text: string): boolean {
  const t = norm(text);
  return NO_PROMISE.some((r) => r.test(t));
}

const RTO = [
  /\b(?:cancel|return|send (?:it )?back|send back|take (?:it )?back|don'?t want (?:it|this|the order|this order)|do not want|not interested|refuse|won'?t (?:take|accept)|never ordered|did not order|didn'?t order|not ordered|return to origin|rto|reject (?:it|the order|this))\b/,
  /\b(?:wapas|waps|vaapas|vapas|nahi chahiye|nahin chahiye|nahi chaiye|mat bhejo|mat bhejna|mat bhejiye|order (?:hi )?nahi kiya|order nahi kia|maine order nahi|return kar(?:o|do|na)?|nahi lena|nahi lunga|reject karo|cancel karo)\b/,
  /कैंसिल|कैंसल|रद्द|वापस|नहीं चाहिए|नही चाहिए|मत भेज|ऑर्डर नहीं किया|ऑर्डर नही किया|मैंने.{0,20}नहीं.{0,10}ऑर्डर|वापसी|रिटर्न|रिजेक्ट|नहीं लूंगा|नहीं लेना|मना करता|मना करती/,
  /ரத்து|வேண்டாம்|தேவையில்லை|திருப்பி|திரும்ப|வாபஸ்|ஆர்டர் செய்யவில்லை|ஆர்டர் செய்யவில்லை|நான்.{0,20}ஆர்டர்.{0,15}இல்லை|உதவி வேண்டாம்|வேண்டாங்க|ரிஜெக்ட்/,
];

export function isRto(text: string): boolean {
  const t = norm(text);
  return RTO.some((r) => r.test(t));
}

const PREPAID_STRONG = [
  /\b(?:online|prepaid|pre-paid|upi|gpay|google pay|phonepe|phone pe|paytm|payment link|pay link|net ?banking|debit card|credit card|card se|link bhej\w*|link bhejo|pay kar\w*|pay karna|pay karta|pay karti|pay karunga)\b/,
  /ऑनलाइन|ऑनलाईन|प्रीपेड|यूपीआई|upi|पेमेंट लिंक|भुगतान लिंक|ऑनलाइन भुगतान|ऑनलाइन पेमेंट|कार्ड से|नेट बैंकिंग/,
  /ஆன்லைன்|ஆன்லைனில்|ப்ரீபெய்டு|யூபிஐ|upi|பணம் செலுத்த|செலுத்தலாமா|செலுத்தலாம்|ஆன்லைன் பணம்|கார்டு மூலம்|இணைப்பு அனுப்பு/,
];

export function wantsPrepaidStrong(text: string): boolean {
  const t = norm(text);
  return PREPAID_STRONG.some((r) => r.test(t));
}

const PREPAID_SOFT = [
  /\b(?:cash nahi|cash nahin|paise nahi|paise nahin|paisa nahi|paisa nahin|cash nahi tha|cash nahi hai|no cash|did not have cash|don'?t have cash|not have cash)\b/,
  /नकद नहीं|नकद नही|पैसे नहीं|पैसे नही|कैश नहीं|कैश नही/,
  /பணம் இல்லை|பணம் இல்ல|கேஷ் இல்லை|கேஷ் இல்ல/,
];

export function wantsPrepaidSoft(text: string): boolean {
  const t = norm(text);
  return PREPAID_SOFT.some((r) => r.test(t));
}

const OFFTARGET_TOPIC = [
  /\b(?:cricket|match|score|ipl|football|weather|movie|film|song|recommend|phone|mobile|laptop|recipe|politics|election|prime minister|news|stock|bitcoin|joke|exam|result|train|flight|hotel|restaurant|capital of|who won|what is|who is|kaun jeeta|kaun jita|kaun jeetega|accha phone|acha phone|phone batao|batao|bataiye)\b/,
  /मैच|क्रिकेट|स्कोर|मौसम|फिल्म|गाना|सलाह|फोन बताओ|अच्छा फोन|कौन जीता|कौन जीतेगा|राजनीति|चुनाव|समाचार|मौसम कैसा/,
  /மேட்ச்|கிரிக்கெட்|ஸ்கோர்|வானிலை|படம்|பாடல்|பரிந்துரை|யார் ஜெயித்தார்|யார் வென்றார்|யார் வெல்வார்|போட்டி|அரசியல்|தேர்தல்|செய்தி|சொல்லுங்கள்/,
];

const DELIVERY_CONTEXT = [
  /\b(?:order|parcel|delivery|deliver|address|pincode|pin code|house|flat|plot|landmark|prepaid|upi|cash|cod|cancel|return|rto|refuse|come|send|reschedule|re-?attempt|travelling|traveling|missed the call|phone band|not home|not at home|want it|chahiye|bhej do|bhej dijiye|aa jao|aa jaiye|wapas)\b/,
  /ऑर्डर|डिलीवरी|पता|पिनकोड|घर पर नहीं|घर पे नहीं|फोन बंद|नकद|कैश|वापस|भेज|आ जाइए|चाहिए|मंगाया/,
  /ஆர்டர்|டெலிவரி|முகவரி|பின்கோடு|வீட்டில் இல்ல|போன்|பணம்|அனுப்பு|வாருங்கள்|வேண்டும்|மீண்டும்/,
];

export function deliveryContext(text: string): boolean {
  const t = norm(text);
  return DELIVERY_CONTEXT.some((r) => r.test(t));
}

export function isOffTopic(text: string): boolean {
  const t = norm(text);
  return !deliveryContext(text) && OFFTARGET_TOPIC.some((r) => r.test(t));
}

const GREETING_ONLY = /^(?:hi+|hello+|hey+|namaste|namaskar|vanakkam|good (?:morning|afternoon|evening)|हैलो|नमस्ते|नमस्कार|வணக்கம்)(?:[\s,!.]*(?:there|ji|sir|madam|bhai|bhaiya|bro|team|டீம்))*[\s.!]*$/i;
const THANKS_ONLY = /^(?:thanks?|thank you|thank u|dhanyavad|dhanyawad|शुक्रिया|धन्यवाद|நன்றி)(?:[\s,!.]*(?:ji|bhai|bhaiya|so much|a lot|very much))*[\s.!]*$/i;

export function isGreetingOnly(text: string): boolean {
  return GREETING_ONLY.test(norm(text));
}

export function isThanksOnly(text: string): boolean {
  return THANKS_ONLY.test(norm(text));
}

// ---------- Reschedule parsing ----------

export interface ParsedReschedule {
  hasDate: boolean;
  hasSlot: boolean;
  slot: Slot | null;
  rawOffset: number | null;
  dayOffset: number | null;
  date: string | null;
  tooFar: boolean;
  sundayMoved: boolean;
  askedSundayOutOfRange: boolean;
  askedPast: boolean;
  worded: boolean;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
  janv: 0, far: 1, dis: 11,
};

function weekdayFromText(t: string): number | null {
  const pats: [RegExp, number][] = [
    [/\b(?:sunday|sun|ravivar|itvaar|itwar|sanivar no)\b|रविवार|इतवार|ஞாயிறு/, 0],
    [/\b(?:monday|mon|somvar|somwar)\b|सोमवार|திங்கள்/, 1],
    [/\b(?:tuesday|tue|tues|mangalvar|mangalwar)\b|मंगलवार|செவ்வாய்/, 2],
    [/\b(?:wednesday|wed|budhvar|budhwar)\b|बुधवार|புதன்/, 3],
    [/\b(?:thursday|thu|thurs|guruvar|guruwar|guruvas)\b|गुरुवार|वीरवार|வியாழன்/, 4],
    [/\b(?:friday|fri|shukravar|shukrawar)\b|शुक्रवार|வெள்ளி/, 5],
    [/\b(?:saturday|sat|shanivar|shaniwar)\b|शनिवार|சனி/, 6],
  ];
  for (const [re, day] of pats) if (re.test(t)) return day;
  return null;
}

function slotFromText(t: string): Slot | null {
  if (/\b(?:morning|monring|mornig|subah|subha|subeh|savere|saver|savare)\b|सुबह|सवेरे|\b(?:[6-9]|10|11)\s*(?:am|a\.m\.?)\b|காலை/.test(t)) return 'morning';
  if (/\b(?:afternoon|after noon|dopahar|dopehar|dupahar|dophar)\b|दोपहर|மதியம்|\b(?:12|1|2|3)\s*(?:pm|p\.m\.?)\b/.test(t)) return 'afternoon';
  if (/\b(?:evening|evning|shaam|sham|shyaam|shyam|sayankal)\b|शाम|மாலை|\b(?:4|5|6|7|8|9)\s*(?:pm|p\.m\.?)\b|\bafter\s+[4-7]\b/.test(t)) return 'evening';
  return null;
}

function monthDate(t: string, today: string): string | null {
  let day = 0;
  let month = -1;
  let m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/);
  if (m) {
    day = Number(m[1]);
    month = MONTH_MAP[m[2].slice(0, 3)] ?? -1;
  }
  if (month < 0) {
    m = t.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
    if (m) {
      day = Number(m[2]);
      month = MONTH_MAP[m[1].slice(0, 3)] ?? -1;
    }
  }
  if (month < 0 || day < 1 || day > 31) return null;
  const year = Number(today.slice(0, 4));
  let candidate = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const check = new Date(`${candidate}T00:00:00Z`);
  if (check.getUTCMonth() !== month) return null;
  if (candidate < today) candidate = `${year + 1}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return candidate;
}

export function parseReschedule(text: string, today: string): ParsedReschedule {
  const t = norm(text);
  const todayDow = weekdayOf(today);
  let rawOffset: number | null = null;
  let askedPast = false;
  let tooFar = false;

  // Phrases that name a day in the past, in all four languages.
  if (/\b(?:yesterday|last\s+week|last\s+month|day\s+before\s+yesterday|beeta\s+kal|bita\s+kal)\b|बीता\s+कल|நேற்று|கடந்த\s+வாரம்/.test(t)) {
    askedPast = true;
  }

  // Phrases that name a time beyond the 3-day window, in all four languages.
  if (
    /\b(?:next\s+week|next\s+month|in\s+(?:a|one|two|2)\s+weeks?|agle\s+haft(?:a|e|ay)|agli\s+haft(?:a|e)|agla\s+hafta|अगले\s+हफ्ते|अगले\s+सप्ताह|अगले\s+महीने)\b|அடுத்த\s+வாரம்|அடுத்த\s+மாதம்/.test(t)
  ) {
    tooFar = true;
  }

  const iso = t.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const isoDate = iso[0];
    const valid = !Number.isNaN(Date.parse(`${isoDate}T00:00:00Z`));
    if (valid) {
      rawOffset = dayDiff(today, isoDate);
      if (rawOffset < 0) askedPast = true;
      if (rawOffset > 3) tooFar = true;
    }
  }

  if (rawOffset === null) {
    // Longer phrases first.
    if (/\bday after tomorrow\b|\bday after\b|\bovermorrow\b|\bparso\b|\bparson\b|\bparsu\b|परसों|परसो|நாளை மறுநாள்|நாள் மறுநாள்/.test(t)) {
      rawOffset = 2;
    } else if (/\btomorrow\b|\btmrw\b|\btmr\b|\btom\b|\bkal\b|(?<!अ)कल(?!म)|நாளை(?!\s*மறுநாள்)/.test(t)) {
      rawOffset = 1;
    } else if (/\btoday\b|\btonight\b|\baaj\b|\baj\b|आज|இன்று|இன்றைக்கு/.test(t)) {
      rawOffset = 0;
    } else {
      let m = t.match(/\bin\s+(\d)\s*(?:days?|din)\b/);
      if (m) rawOffset = Number(m[1]);
      if (rawOffset === null) {
        m = t.match(/\b(\d)\s*(?:days?|din)\s*(?:later|baad|bad|mein|me|from now)\b/);
        if (m) rawOffset = Number(m[1]);
      }
      if (rawOffset === null) {
        m = t.match(/\b(ek|one|do|two|teen|three|char|four)\s*(?:din|days?)\s*(?:baad|bad|mein|me|later)\b/);
        if (m) rawOffset = { ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, four: 4 }[m[1]] ?? null;
      }
      if (rawOffset === null) {
        const wd = weekdayFromText(t);
        if (wd !== null) rawOffset = (wd - todayDow + 7) % 7;
      }
      if (rawOffset === null) {
        const md = monthDate(t, today);
        if (md) rawOffset = dayDiff(today, md);
      }
    }
  }

  if (rawOffset !== null) {
    if (rawOffset < 0) askedPast = true;
    if (rawOffset > 3) tooFar = true;
  }

  let dayOffset: number | null = null;
  let date: string | null = null;
  let sundayMoved = false;
  let askedSundayOutOfRange = false;

  if (rawOffset !== null && !tooFar && !askedPast) {
    dayOffset = rawOffset;
    const dow = (todayDow + dayOffset) % 7;
    if (dow === 0) {
      if (dayOffset + 1 <= 3) {
        dayOffset += 1;
        sundayMoved = true;
      } else {
        tooFar = true;
        askedSundayOutOfRange = true;
        dayOffset = null;
      }
    }
    if (dayOffset !== null) date = addDays(today, dayOffset);
  }

  const slot = slotFromText(t);
  const worded = /\b(?:reschedule|re-?schedule|re-?attempt|reattempt|schedule|come later|deliver later|send later|baad mein|baad me|bad mein|bad me|phir se|dobara|aana|aa jao|aa jaiye|aa sakte|aao|bhej do|bhej dijiye|bhejo|bhejein|ghar pe nahi|ghar par nahi|not home|not at home|travelling|traveling|missed the call)\b|बाद में|दोबारा|फिर से|आ जाइए|आइए|भेज दीजिए|भेजिए|घर पर नहीं|घर पे नहीं|मंगाया|வாருங்கள்|அனுப்புங்கள்|மீண்டும்|வீட்டில் இல்ல|மன்னிக்கவும்/.test(t);

  return {
    hasDate: dayOffset !== null,
    hasSlot: slot !== null,
    slot,
    rawOffset,
    dayOffset,
    date,
    tooFar,
    sundayMoved,
    askedSundayOutOfRange,
    askedPast,
    worded,
  };
}

// ---------- Address parsing ----------

export interface ParsedAddress {
  line1: string;
  landmark: string;
  pincodeRaw: string;
  hasInfo: boolean;
  addressIntent: boolean;
}

const PIN_LABEL = /(?:pin\s*code|pincode|\bpin\b|पिनकोड|பின்கோடு|\bzip\b)\s*[:\-]?\s*(\d{4,7})/i;
const PIN_LABEL_STRIP = /(?:pin\s*code|pincode|\bpin\b|पिनकोड|பின்கோடு|\bzip\b)\s*[:\-]?\s*\d{4,7}/gi;
const ADDRESS_INTENT = /(?:\baddress\b|\bhouse\b|\bflat\b|\bplot\b|\bbuilding\b|\bapartment\b|\blane\b|\bcolony\b|\bnagar\b|\broad\b|\bstreet\b|\bhouse no\b|\bpincode\b|\bpin\b|पता|मकान|पिनकोड|முகவரி|வீட்டு|பின்கோடு|\bghar ka number\b)/i;

function cleanLandmark(raw: string): string {
  return raw
    .replace(PIN_LABEL_STRIP, '')
    .replace(/^(?:and|with|aur|landmark|near|opposite|beside|behind)\s+/i, '')
    .replace(/^[:\-\s]+/, '')
    .replace(/[\s,.\-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const CITIES = new Set([
  'mumbai', 'delhi', 'new delhi', 'bengaluru', 'bangalore', 'chennai', 'lucknow', 'jaipur', 'coimbatore', 'pune', 'patna', 'hyderabad', 'kolkata', 'ahmedabad', 'surat', 'noida', 'gurugram', 'gurgaon', 'faridabad', 'ghaziabad', 'kochi', 'madurai',
]);

export function parseAddress(text: string): ParsedAddress {
  let work = String(text || '')
    .normalize('NFC')
    .replace(/[।;]/g, ',')
    .replace(/[\r\n]+/g, ', ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const addressIntent = ADDRESS_INTENT.test(work);

  let pincodeRaw = '';
  const labelled = work.match(PIN_LABEL);
  if (labelled) {
    pincodeRaw = labelled[1];
  } else {
    const nums = [...work.matchAll(/(?<!\d)(\d{4,7})(?!\d)/g)];
    if (nums.length) {
      // Prefer a 6-digit number. This avoids treating a house number as a pincode.
      const six = nums.filter((m) => m[1].length === 6);
      const pick = six.length ? six[six.length - 1] : nums[nums.length - 1];
      const before = work.slice(Math.max(0, (pick.index ?? 0) - 14), pick.index ?? 0);
      if (!/(?:house|flat|plot|sector|floor|door|block|phase|lane|no\.?|number|नंबर|संख्या)\s*$/i.test(before)) pincodeRaw = pick[1];
      else if (nums.length > 1) pincodeRaw = nums[nums.length - 1][1];
    }
  }

  let landmark = '';
  const pre = work.match(/([^,]+?)\s+(?:ke\s+paas(?:\s+mein)?|ke\s+pass|ke\s+samne|ke\s+saamne|ke\s+bagal(?:\s+mein)?|ke\s+nazdeek|ke\s+kareeb|के\s+पास|के\s+सामने|के\s+बगल(?:\s+में)?|के\s+नज़दीक|के\s+करीब|அருகில்|அருகே|எதிரில்|பக்கத்தில்)/i);
  if (pre && pre.index !== undefined) {
    landmark = cleanLandmark(pre[1]);
    work = `${work.slice(0, pre.index)} ${work.slice(pre.index + pre[0].length)}`;
  } else {
    const near = work.match(/\b(?:landmark|near|opposite|beside|behind|next\s+to|close\s+to)\b\s*[:\-]?\s*([^,]+)/i);
    if (near && near.index !== undefined) {
      landmark = cleanLandmark(near[1]);
      work = `${work.slice(0, near.index)} ${work.slice(near.index + near[0].length)}`;
    }
  }

  // Remove pincode labels and the chosen number from the address text.
  work = work.replace(PIN_LABEL_STRIP, ' ');
  if (pincodeRaw) {
    const pin = pincodeRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    work = work.replace(new RegExp(`(?<!\\d)${pin}(?!\\d)`, 'g'), ' ');
  }

  // Remove problem statements and prefixes, not address content.
  const prefixes: RegExp[] = [
    /\b(?:the\s+)?address\s+(?:is\s+)?(?:wrong|incorrect|not correct|incomplete|missing|galat(?:\s+hai)?)\b/gi,
    /\b(?:my\s+)?address\s+(?:is|hai)\b/gi,
    /\b(?:full\s+)?address\s*[:\-]?\s*/gi,
    /\b(?:ghar|house)\s+(?:ka\s+)?(?:number|no\.?|num)\s+(?:missing|nahi|nahin|galat)\s*(?:tha|hai|h)?\b/gi,
    /\b(?:house|flat|plot)\s+no\.?\s+is\s+missing\b/gi,
    /\b(?:house|flat|plot)\s+number\s+is\s+missing\b/gi,
    /(?:मेरा\s+)?(?:पूरा\s+)?पता\s*(?:गलत|अधूरा|अधूरी|सही|मिसिंग)?\s*(?:है|था|थी)?\s*[:,]?/gi,
    /(?:घर|मकान)\s+(?:का\s+)?(?:नंबर|नम्बर)\s+(?:नहीं|नही|मिसिंग|गलत)?\s*(?:था|थी|है)?\s*[:,]?/gi,
    /(?:என்\s+)?(?:முழு\s+)?முகவரி\s*(?:தவறு|தவறானது|முழுமையில்லை|அபூர்வம்|சரியில்லை)?\s*[:,]?/gi,
    /வீட்டு\s+எண்\s*(?:இல்லை|மிஸ்)?\s*[:,]?/gi,
    /\b(?:wrong|incorrect|galat)\s+(?:pincode|pin)\b/gi,
    /\b(?:pincode|pin)\s+(?:is\s+)?(?:wrong|incorrect|galat)\b/gi,
    /(?:गलत|ग़लत)\s*पिनकोड|पिनकोड\s*(?:गलत|ग़लत)/gi,
    /தவறான\s*பின்கோடு|பின்கோடு\s*தவறு/gi,
    /\b(?:same address|address same|address wahi hai|address vahi hai)\b/gi,
    /(?:पता\s+वही\s+है|वही\s+पता\s+है)/gi,
    /(?:முகவரி\s+அதுவே|அதே\s+முகவரி)/gi,
  ];
  for (const p of prefixes) work = work.replace(p, ' ');
  // Apologies can sit in front of a pincode-only correction.
  work = work
    .replace(/(?:माफ़|माफ|सॉरी)\s+(?:कीजिए|करें|करो|हो)?/gi, ' ')
    .replace(/\b(?:sorry|maaf|maafi)\s+(?:kijiye|karo|karen|hai)?\b/gi, ' ')
    .replace(/மன்னிக்கவும்|மன்னிக்க/g, ' ');

  // Sentence separators and commas split the address into parts.
  work = work.replace(/\.\s+(?=[a-z\u0900-\u097F\u0B80-\u0BFF])/gi, ',');
  let parts = work
    .split(',')
    .map((s) => s.replace(/^[\s.:;\-]+|[\s.:;\-]+$/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  parts = parts
    .map((s) => s.replace(/^(?:it\s+is|it's|this\s+is|is|and|aur|please|kindly|my\s+address\s+is|address\s+is|address)\s*[:\-]?\s*/i, '').trim())
    .filter((s) => {
      if (!s) return false;
      if (/^(?:hai|h|ha|is|it|please|pls|thanks?|thank you|sorry|maaf|maafi|correct|sahi|ok|okay|actual|actually|asli|है|हैं|था|थी|माफ़|माफ|सॉरी|சரி|ஆம்|நன்றி|மன்னிக்கவும்)$/i.test(s)) return false;
      if (/^(?:wrong|incorrect|missing|incomplete|galat|गलत|अधूरा|தவறு|not ordered)\b/i.test(s) && !/\d/.test(s)) return false;
      if (/^(?:landmark|near|opposite|beside|behind|ke paas|ke pass|के पास|அருகில்|அருகே)\b/i.test(s)) return false;
      if (CITIES.has(s.toLowerCase())) return false;
      if (s.length < 2) return false;
      return true;
    });

  // Some messages have "near X" in a part that was not comma separated from the address.
  parts = parts.map((s) => s.replace(/\s+(?:ke\s+paas|ke\s+pass|के\s+पास|அருகில்|அருகே)\s*$/i, '').trim()).filter(Boolean);

  let line1 = parts.join(', ').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/^,\s*|,\s*$/g, '').trim();
  if (line1.length > 200) line1 = line1.slice(0, 200).trim();
  if (line1 && line1.length < 4) line1 = '';
  if (landmark.length > 120) landmark = landmark.slice(0, 120).trim();

  return {
    line1,
    landmark,
    pincodeRaw,
    hasInfo: Boolean(line1 || landmark || pincodeRaw),
    addressIntent,
  };
}

export function pincodeFromText(text: string): string {
  return parseAddress(text).pincodeRaw;
}

// Address-only intent phrases such as "address is wrong" with no new details.
export function isAddressIntentOnly(text: string): boolean {
  const t = norm(text);
  return /(?:\baddress\b.{0,20}\b(?:wrong|incorrect|change|update|galat|problem|issue)|\b(?:wrong|incorrect|change|update)\b.{0,20}\baddress\b|घर का नंबर|पता गलत|पता अधूरा|முகவரி தவறு|முகவரி மாற்ற)/.test(t);
}
