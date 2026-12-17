// Veri Kaybı Önleme (DLP) ve zararlı bağlantı sezgileri — saf fonksiyonlar.
// LAB / PENTEST ARTEFAKTI: harici bağımlılık yok; yalnızca metin tarar,
// eşleşen ham değerleri saklamaz veya döndürmez (yalnızca tür, adet, gerekçe).

export const DLP_MODES = ['monitor', 'quarantine'];

const WEIGHTS = {
  credit_card: 50,
  tckn: 40,
  iban: 30,
  keyword: 35,
  phishing_url: 50,
  phone: 15,
  email: 10,
};

const SEVERITY = {
  credit_card: 'high',
  tckn: 'high',
  phishing_url: 'high',
  iban: 'medium',
  keyword: 'medium',
  phone: 'low',
  email: 'low',
};

const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly',
  'cutt.ly', 'rb.gy', 'shorturl.at', 'rebrand.ly', 'tiny.cc', 's.id', 'lnkd.in',
  't.ly', 'shorte.st', 'adf.ly', 'bl.ink',
]);

const RISKY_TLDS = new Set([
  'zip', 'mov', 'top', 'xyz', 'click', 'country', 'gq', 'tk', 'ml', 'cf',
  'work', 'loan', 'icu', 'buzz', 'cam', 'rest', 'sbs', 'cfd', 'fit', 'monster',
]);

const URL_CANDIDATE = /(?:https?:\/\/|www\.)[^\s<>"'`]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"'`]*)?/gi;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi;
const PHONE = /(?:\+?90[\s.-]?|0)?\(?5\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/g;

export function luhnValid(digits) {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

export function tcknValid(value) {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const d = value.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const tenth = (odd * 7 - even) % 10;
  if (tenth !== d[9]) return false;
  const sum10 = d.slice(0, 10).reduce((a, b) => a + b, 0);
  return sum10 % 10 === d[10];
}

export function ibanValid(value) {
  const raw = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(raw)) return false;
  const rearranged = raw.slice(4) + raw.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const piece = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of piece) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function addFinding(map, type, extra = {}) {
  const current = map.get(type) || { type, severity: SEVERITY[type] || 'low', count: 0 };
  current.count += 1;
  if (extra.reasons) {
    current.reasons = current.reasons || [];
    for (const reason of extra.reasons) {
      if (!current.reasons.includes(reason)) current.reasons.push(reason);
    }
  }
  map.set(type, current);
}

function scanCreditCards(text, map) {
  const candidates = text.match(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g) || [];
  for (const candidate of candidates) {
    const digits = candidate.replace(/\D/g, '');
    if (luhnValid(digits)) addFinding(map, 'credit_card');
  }
}

function scanTckn(text, map) {
  const candidates = text.match(/(?<!\d)[1-9]\d{10}(?!\d)/g) || [];
  for (const candidate of candidates) {
    if (tcknValid(candidate)) addFinding(map, 'tckn');
  }
}

function scanIban(text, map) {
  const candidates = text.match(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g) || [];
  for (const candidate of candidates) {
    if (ibanValid(candidate.replace(/\s+/g, ''))) addFinding(map, 'iban');
  }
}

function scanPhones(text, map) {
  const withoutCards = text.replace(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g, ' ');
  const matches = withoutCards.match(PHONE) || [];
  if (matches.length) addFinding(map, 'phone');
}

function urlReasons(rawUrl) {
  const reasons = [];
  let parsed;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
    parsed = new URL(withScheme);
  } catch {
    return reasons;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return reasons;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) reasons.push('ip_host');
  if (host.startsWith('xn--') || host.includes('.xn--')) reasons.push('punycode');
  if (parsed.username || parsed.password) reasons.push('userinfo');
  if (SHORTENERS.has(host)) reasons.push('shortener');
  const tld = host.split('.').pop();
  if (RISKY_TLDS.has(tld)) reasons.push('risky_tld');
  if (host.length > 60 || (host.match(/-/g) || []).length >= 4) reasons.push('suspicious_host');
  if (host.split('.').length >= 6) reasons.push('deep_subdomain');
  return reasons;
}

function scanUrls(text, map) {
  // E-posta adreslerinin alan adı kısmı URL sayılmasın.
  const withoutEmails = text.replace(EMAIL, ' ');
  const candidates = withoutEmails.match(URL_CANDIDATE) || [];
  for (const candidate of candidates) {
    const reasons = urlReasons(candidate);
    if (reasons.length) addFinding(map, 'phishing_url', { reasons });
  }
}

function scanKeywords(text, keywords, map) {
  if (!keywords.length) return;
  const haystack = text.toLocaleLowerCase('tr-TR');
  for (const keyword of keywords) {
    if (haystack.includes(keyword.toLocaleLowerCase('tr-TR'))) addFinding(map, 'keyword');
  }
}

/** Kullanıcı girdisinden güvenli DLP kural seti üretir. */
export function normalizeDlpRules(input, fallback = { enabled: true, mode: 'monitor', keywords: [] }) {
  const source = input && typeof input === 'object' ? input : {};
  const enabled = typeof source.enabled === 'boolean' ? source.enabled : Boolean(fallback.enabled);
  const mode = DLP_MODES.includes(source.mode) ? source.mode : (DLP_MODES.includes(fallback.mode) ? fallback.mode : 'monitor');
  const rawKeywords = Array.isArray(source.keywords) ? source.keywords : (Array.isArray(fallback.keywords) ? fallback.keywords : []);
  const keywords = [...new Set(rawKeywords
    .filter((k) => typeof k === 'string')
    .map((k) => k.trim())
    .filter((k) => k.length >= 2 && k.length <= 100))]
    .slice(0, 100);
  return { enabled, mode, keywords };
}

/**
 * Metni tarar. Dönen risk nesnesi ham eşleşme içermez.
 * @returns {{level: 'none'|'low'|'medium'|'high', score: number, findings: Array<object>}}
 */
export function scanText(text, rules = {}) {
  const empty = { level: 'none', score: 0, findings: [] };
  if (rules.enabled === false) return empty;
  if (typeof text !== 'string' || text.trim() === '') return empty;

  const map = new Map();
  scanCreditCards(text, map);
  scanTckn(text, map);
  scanIban(text, map);
  if ((text.match(EMAIL) || []).length) addFinding(map, 'email');
  scanPhones(text, map);
  scanUrls(text, map);
  scanKeywords(text, Array.isArray(rules.keywords) ? rules.keywords : [], map);

  const findings = [...map.values()];
  if (!findings.length) return empty;

  let score = 0;
  for (const finding of findings) {
    score += (WEIGHTS[finding.type] || 10) + Math.min(3, finding.count - 1) * 5;
  }
  score = Math.min(100, score);
  const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';
  return { level, score, findings };
}
