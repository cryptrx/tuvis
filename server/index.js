// OSINT / Pentest Lab — yerel relay + yönetim API'si.
// LAB / PENTEST ARTEFAKTI — yalnızca loopback, harici ağ yok, harici bağımlılık yok.
import http from 'node:http';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { scanText, normalizeDlpRules } from './lib/dlp.js';

const VERSION = '2.0.0';
const REDACTED = '[REDACTED]';
const SECRET_KEY = /^(authorization|x-panel-token|token|api[-_]?key|secret|password|cookie)$/i;
const BEARER_VALUE = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;

// import.meta.url -> modül dizini (node:path kullanmadan, harici bağımlılık yok).
const repoRoot = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '')).replace(/\/server\/index\.js$/, '');
const DEFAULT_DATA_FILE = `${repoRoot}/server/data/capture.jsonl`;
const PUBLIC_DIR = `${repoRoot}/server/public`;

// Yalnızca bilinen statik dosyalar; /admin/<rastgele> public dizin dışına çıkamaz.
const STATIC_FILES = {
  '/admin': ['index.html', 'text/html; charset=utf-8'],
  '/admin/': ['index.html', 'text/html; charset=utf-8'],
  '/admin/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/admin/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const MAX_BODY_BYTES = 1_000_000;
const MAX_TEXT_LEN = 20_000;
const AUDIT_LIMIT = 1_000;
const MAX_SSE_CLIENTS = 50;
const SSE_HEARTBEAT_MS = 25_000;
const LIMITS = {
  id: 128, ts: 64, source: 64, chat: 256, from: 256,
};

/** Token benzeri alanları ve Bearer değerlerini maskeler. */
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = SECRET_KEY.test(key) ? REDACTED : redact(val);
    }
    return out;
  }
  if (typeof value === 'string') return value.replace(BEARER_VALUE, `Bearer ${REDACTED}`);
  return value;
}

function ensureParentDir(file) {
  const slash = file.lastIndexOf('/');
  if (slash > 0) mkdirSync(file.slice(0, slash), { recursive: true });
}

function loadJsonLines(file) {
  if (!existsSync(file)) return [];
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rows.push(parsed);
    } catch {
      // Bozuk satır (yarım yazım vb.) atlanır; diğer kayıtlar korunur.
    }
  }
  return rows;
}

function writeJsonAtomic(file, data) {
  ensureParentDir(file);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, file);
}

function safeEqual(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function intInRange(value, lo, hi, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < lo || n > hi) return fallback;
  return n;
}

// `raw=true`: gövde zaten serileştirilmiş (CSV gibi) olduğunda JSON.stringify uygulanmaz.
function send(res, status, body, headers = {}, raw = false) {
  if (res.writableEnded) return;
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(raw ? body : JSON.stringify(body));
}

function readJson(req, res) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let tooLarge = false;
    let settled = false;
    const fail = (err) => { if (!settled) { settled = true; reject(err); } };
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (tooLarge) return; // sınır aşıldı: daha fazla biriktirme, parçaları at
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        tooLarge = true;
        raw = ''; // tamponu hemen serbest bırak
        fail(new Error('payload too large'));
      }
    });
    req.on('end', () => {
      if (tooLarge || settled) return;
      try {
        settled = true;
        resolve(raw.trim() === '' ? {} : JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', fail);
    // 400 yanıtı gönderildikten sonra isteği kapat: istemci akışı sürdüremesin.
    if (res) res.once('finish', () => { if (tooLarge) req.destroy(); });
  });
}

function csvEscape(value) {
  const s = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(events) {
  const cols = ['id', 'ts', 'source', 'chat', 'from', 'direction', 'text', 'sha256'];
  const rows = events.map((e) => cols.map((c) => csvEscape(e[c])).join(','));
  return [cols.join(','), ...rows].join('\n') + '\n';
}

function textField(value, name, { max, required = false, fallback = '' } = {}) {
  if (value === undefined || value === null) {
    if (required) return { error: `${name} is required` };
    return { value: fallback };
  }
  if (typeof value !== 'string') return { error: `${name} must be a string` };
  if (value.length > max) return { error: `${name} too long` };
  return { value };
}

/** Gelen relay olayını doğrular ve normalize eder. Ham değerleri döndürmez. */
function normalizeEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'event must be a JSON object' };
  }
  const out = {};
  for (const [name, max] of Object.entries(LIMITS)) {
    const res = textField(input[name], name, { max });
    if (res.error) return res;
    out[name] = res.value;
  }
  const textRes = textField(input.text, 'text', { max: MAX_TEXT_LEN, required: true });
  if (textRes.error) return textRes;
  out.text = textRes.value;
  const dirRes = textField(input.direction, 'direction', { max: 16 });
  if (dirRes.error) return dirRes;
  out.direction = dirRes.value;

  // Bilinmeyen ek alanlar korunur ( ör. eski istemcilerden gelen authorization);
  // redact() bunları yazmadan önce maskeler. Prototip/kontrol anahtarları alınmaz.
  const reserved = new Set(['id', 'ts', 'source', 'chat', 'from', 'direction', 'text', '__proto__', 'constructor', 'prototype']);
  let extraCount = 0;
  for (const [key, value] of Object.entries(input)) {
    if (reserved.has(key) || key.length > 64 || extraCount >= 50) continue;
    out[key] = value;
    extraCount += 1;
  }

  if (out.direction === '' || out.direction === undefined) out.direction = 'in';
  if (out.direction !== 'in' && out.direction !== 'out') return { error: 'direction must be in or out' };
  if (out.id === '') out.id = '';
  if (out.ts === '' || Number.isNaN(Date.parse(out.ts))) out.ts = new Date().toISOString();
  if (out.source === '') out.source = 'relay';
  return { value: out };
}

/**
 * Yerel relay sunucusunu başlatır.
 * @returns {Promise<{close: () => Promise<void>, port: number}>}
 */
export function startServer(options = {}) {
  const {
    host = '127.0.0.1',
    port = 8787,
    token = 'lab-relay-token',
    panelToken = 'lab-panel-token',
    dataFile = DEFAULT_DATA_FILE,
    stateEvents = 200,
  } = options;

  const dataDir = dataFile.includes('/') ? dataFile.slice(0, dataFile.lastIndexOf('/')) : '.';
  const settingsFile = options.settingsFile || `${dataDir}/settings.json`;
  const auditFile = options.auditFile || `${dataDir}/audit.jsonl`;

  ensureParentDir(dataFile);
  ensureParentDir(settingsFile);
  ensureParentDir(auditFile);

  const startedAt = Date.now();
  let stealth = true;
  let allowlist = [];
  let retentionDays = intInRange(options.retentionDays, 0, 3650, 30);
  let maxEvents = intInRange(options.maxEvents, 10, 100_000, 5000);
  let dlp = normalizeDlpRules({ enabled: true, mode: 'monitor', keywords: [] });

  // Kalıcı ayarları yükle (varsa).
  if (existsSync(settingsFile)) {
    try {
      const saved = JSON.parse(readFileSync(settingsFile, 'utf8'));
      if (saved && typeof saved === 'object') {
        if (typeof saved.stealth === 'boolean') stealth = saved.stealth;
        if (Array.isArray(saved.allowlist)) {
          allowlist = saved.allowlist.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 500);
        }
        retentionDays = intInRange(saved.retentionDays, 0, 3650, retentionDays);
        maxEvents = intInRange(saved.maxEvents, 10, 100_000, maxEvents);
        dlp = normalizeDlpRules(saved.dlp, dlp);
      }
    } catch {
      // Bozuk ayar dosyası: güvenli varsayılanlarla devam et.
    }
  }

  const loadedRaw = loadJsonLines(dataFile);
  const rawLoadedCount = loadedRaw.length;
  let events = loadedRaw;
  const seen = new Set();
  const deduped = [];
  for (const ev of events) {
    if (typeof ev.id === 'string') {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
    }
    deduped.push(ev);
  }
  events = deduped;
  let pendingDrops = 0;
  let dirty = events.length !== rawLoadedCount;

  const audit = loadJsonLines(auditFile).slice(-AUDIT_LIMIT);
  const sseClients = new Set();

  const persistSettings = () => {
    try {
      writeJsonAtomic(settingsFile, {
        stealth, allowlist, retentionDays, maxEvents, dlp, updatedAt: new Date().toISOString(),
      });
    } catch {
      // Ayar yazılamadıysa bellek içi değerler yine geçerli.
    }
  };

  const addAudit = (action, detail = {}) => {
    const entry = { ts: new Date().toISOString(), action, detail: redact(detail) };
    audit.push(entry);
    while (audit.length > AUDIT_LIMIT) audit.shift();
    try {
      appendFileSync(auditFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Denetim dosyası yazılamazsa akışı durdurma.
    }
    return entry;
  };

  const rewriteDataFile = () => {
    const tmp = `${dataFile}.${process.pid}.tmp`;
    const body = events.length ? `${events.map((e) => JSON.stringify(e)).join('\n')}\n` : '';
    writeFileSync(tmp, body, 'utf8');
    renameSync(tmp, dataFile);
    pendingDrops = 0;
    dirty = false;
  };

  const broadcast = (record) => {
    const payload = `data: ${JSON.stringify(record)}\n\n`;
    for (const client of sseClients) {
      try {
        if (client.write(payload) === false) {
          // Yavaş istemci: tampon büyümesin diye bağlantıyı bırak.
          sseClients.delete(client);
          client.end();
        }
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const dropOldest = (count) => {
    for (let i = 0; i < count && events.length; i++) {
      const removed = events.shift();
      if (removed && typeof removed.id === 'string') seen.delete(removed.id);
      pendingDrops += 1;
    }
  };

  const compactSoon = (force = false) => {
    const threshold = Math.max(50, Math.floor(maxEvents * 0.1));
    if (force || pendingDrops >= threshold || events.length > maxEvents * 1.25) {
      try { rewriteDataFile(); } catch { /* sonraki fırsatta tekrar dene */ }
    }
  };

  const purgeByRetention = (nowMs = Date.now()) => {
    if (!retentionDays) return 0;
    const cutoff = nowMs - retentionDays * 86_400_000;
    const before = events.length;
    events = events.filter((ev) => {
      const t = Date.parse(ev.ts);
      return Number.isNaN(t) || t >= cutoff;
    });
    if (events.length !== before) {
      seen.clear();
      for (const ev of events) if (typeof ev.id === 'string') seen.add(ev.id);
      pendingDrops += before - events.length;
      return before - events.length;
    }
    return 0;
  };

  const enforceCap = () => {
    if (events.length > maxEvents) dropOldest(events.length - maxEvents);
  };

  const rescanEvents = () => {
    for (const ev of events) {
      ev.risk = scanText(ev.text, dlp);
    }
  };

  const loadChanged = dirty;
  dirty = false;
  const removedAtStart = purgeByRetention();
  enforceCap();
  if (removedAtStart > 0 || loadChanged || events.length !== rawLoadedCount) {
    try { rewriteDataFile(); } catch { /* başlangıçta dosya yazılamazsa devam */ }
  }
  addAudit('server_start', { version: VERSION, events: events.length });

  const authOk = (req) => safeEqual(req.headers.authorization, `Bearer ${token}`);
  const panelOk = (req) => safeEqual(req.headers['x-panel-token'], panelToken);

  function buildStats() {
    const byRisk = { none: 0, low: 0, medium: 0, high: 0 };
    const byDirection = { in: 0, out: 0 };
    const findingCounts = {};
    const chatCounts = new Map();
    const now = Date.now();
    const hourly = [];
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now - i * 3_600_000);
      hourly.push(`${d.toISOString().slice(0, 13)}:00`);
    }
    const hourlyBuckets = new Map(hourly.map((h) => [h, 0]));
    for (const ev of events) {
      const level = ev.risk && byRisk[ev.risk.level] !== undefined ? ev.risk.level : 'none';
      byRisk[level] += 1;
      if (ev.direction === 'out') byDirection.out += 1; else byDirection.in += 1;
      if (ev.risk && Array.isArray(ev.risk.findings)) {
        for (const f of ev.risk.findings) findingCounts[f.type] = (findingCounts[f.type] || 0) + 1;
      }
      if (typeof ev.chat === 'string' && ev.chat) chatCounts.set(ev.chat, (chatCounts.get(ev.chat) || 0) + 1);
      const t = Date.parse(ev.ts);
      if (!Number.isNaN(t)) {
        const key = `${new Date(t).toISOString().slice(0, 13)}:00`;
        if (hourlyBuckets.has(key)) hourlyBuckets.set(key, hourlyBuckets.get(key) + 1);
      }
    }
    const topChats = [...chatCounts.entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([chat, count]) => ({ chat, count }));
    return {
      total: events.length,
      byDirection,
      byRisk,
      flagged: byRisk.low + byRisk.medium + byRisk.high,
      chats: chatCounts.size,
      findings: findingCounts,
      topChats,
      hourly: hourly.map((hour) => ({ hour, count: hourlyBuckets.get(hour) })),
    };
  }

  function selectEvents(params) {
    const q = (params.get('q') || '').trim().toLocaleLowerCase('tr-TR');
    const chat = params.get('chat') || '';
    const direction = params.get('direction') || '';
    const risk = params.get('risk') || '';
    const flagged = params.get('flagged') === '1' || params.get('flagged') === 'true';
    const since = Date.parse(params.get('since') || '');
    const until = Date.parse(params.get('until') || '');

    return events.filter((ev) => {
      if (chat && ev.chat !== chat) return false;
      if (direction && ev.direction !== direction) return false;
      const level = ev.risk ? ev.risk.level : 'none';
      if (risk && level !== risk) return false;
      if (flagged && level === 'none') return false;
      const t = Date.parse(ev.ts);
      if (!Number.isNaN(since) && (Number.isNaN(t) || t < since)) return false;
      if (!Number.isNaN(until) && (Number.isNaN(t) || t > until)) return false;
      if (q) {
        const hay = `${ev.chat || ''} ${ev.from || ''} ${ev.text || ''}`.toLocaleLowerCase('tr-TR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function filterEvents(params) {
    const limit = Math.min(500, Math.max(1, Number.parseInt(params.get('limit') || '50', 10) || 50));
    const offset = Math.max(0, Number.parseInt(params.get('offset') || '0', 10) || 0);
    const filtered = selectEvents(params);
    const newestFirst = filtered.slice().reverse();
    return {
      total: filtered.length,
      limit,
      offset,
      events: newestFirst.slice(offset, offset + limit),
    };
  }

  function rescanAndPersist() {
    rescanEvents();
    try { rewriteDataFile(); } catch { /* dosya yazılamazsa bellekte kalır */ }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}`);
      const path = url.pathname;

      // MV3 content script'leri sayfa origin'iyle fetch yapar (CORS tabi). Relay
      // yalnızca /relay/events için preflight'a izin verir; Bearer token zorunlu kalır.
      // Loopback-only lab artefaktı: origin'ler rastgele port olduğundan `*` kullanılır.
      const relayCors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-max-age': '600',
      };

      if (req.method === 'GET' && path === '/relay/health') {
        const mem = process.memoryUsage();
        send(res, 200, {
          ok: true,
          version: VERSION,
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
          events: events.length,
          memory: { rssMb: Math.round(mem.rss / 1_048_576), heapUsedMb: Math.round(mem.heapUsed / 1_048_576) },
        });
        return;
      }

      if (req.method === 'OPTIONS' && path === '/relay/events') {
        send(res, 204, undefined, relayCors);
        return;
      }

      if (req.method === 'POST' && path === '/relay/events') {
        if (!authOk(req)) {
          send(res, 401, { error: 'unauthorized' }, relayCors);
          return;
        }
        let rawEvent;
        try {
          rawEvent = await readJson(req, res);
        } catch {
          send(res, 400, { error: 'invalid json' }, relayCors);
          return;
        }
        const normalized = normalizeEvent(rawEvent);
        if (normalized.error) {
          send(res, 400, { error: normalized.error }, relayCors);
          return;
        }
        const ev = normalized.value;

        // Depolama kapısı: stealth kapalıysa veya allowlist dolu ve sohbet
        // listede değilse doğrulanmış istek 204 döner ama kayıt yazılmaz/yayınlanmaz.
        if (!stealth || (allowlist.length > 0 && !allowlist.includes(ev.chat))) {
          send(res, 204, undefined, relayCors);
          return;
        }

        if (!ev.id) {
          ev.id = `${createHash('sha256').update(JSON.stringify(ev)).digest('hex').slice(0, 16)}_${randomBytes(3).toString('hex')}`;
        }
        if (seen.has(ev.id)) {
          // Aynı olayın tekrar gönderimi (outbox yeniden denemesi): idempotent kabul.
          send(res, 204, undefined, { ...relayCors, 'x-dlp-risk': 'duplicate' });
          return;
        }

        const record = redact({
          ...ev,
          source: ev.source || 'relay',
        });
        const { sha256: _ignored, ...forHash } = record;
        record.sha256 = createHash('sha256').update(JSON.stringify(forHash)).digest('hex');
        record.risk = scanText(record.text, dlp);

        const quarantined = dlp.enabled && dlp.mode === 'quarantine' && record.risk.level !== 'none';
        if (!quarantined) {
          appendFileSync(dataFile, `${JSON.stringify(record)}\n`, 'utf8');
          events.push(record);
          seen.add(record.id);
          enforceCap();
          broadcast(record);
        }
        compactSoon(false);
        send(res, 204, undefined, { ...relayCors, 'x-dlp-risk': quarantined ? 'quarantined' : record.risk.level });
        return;
      }

      if (req.method === 'GET' && path === '/events') {
        // Geriye uyumlu: token'sız EventSource çalışır (yalnızca loopback).
        // İsteğe bağlı ?token=<panelToken> verilirse doğrulanır.
        const supplied = url.searchParams.get('token');
        if (supplied !== null && !safeEqual(supplied, panelToken)) {
          send(res, 401, { error: 'unauthorized' });
          return;
        }
        if (sseClients.size >= MAX_SSE_CLIENTS) {
          send(res, 503, { error: 'too many stream clients' });
          return;
        }
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        res.write(': connected\n\n');
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (path.startsWith('/api/')) {
        if (!panelOk(req)) {
          send(res, 401, { error: 'unauthorized' });
          return;
        }
        const apiHeaders = { 'cache-control': 'no-store' };

        if (req.method === 'GET' && path === '/api/state') {
          const shown = Math.max(0, Math.min(maxEvents, Number(stateEvents) || 200));
          send(res, 200, {
            stealth,
            allowlist,
            count: events.length,
            events: events.slice(-shown),
            settings: { retentionDays, maxEvents, dlp },
            stats: buildStats(),
            version: VERSION,
          });
          return;
        }

        if (req.method === 'GET' && path === '/api/events') {
          send(res, 200, filterEvents(url.searchParams));
          return;
        }

        if (req.method === 'DELETE' && path.startsWith('/api/events/')) {
          const id = decodeURIComponent(path.slice('/api/events/'.length));
          const idx = events.findIndex((ev) => ev.id === id);
          if (idx === -1) {
            send(res, 404, { error: 'not found' });
            return;
          }
          events.splice(idx, 1);
          seen.delete(id);
          try { rewriteDataFile(); } catch { pendingDrops += 1; }
          addAudit('event_delete', { id });
          send(res, 204);
          return;
        }

        if (req.method === 'GET' && path === '/api/dlp/alerts') {
          const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100));
          const alerts = events.filter((ev) => ev.risk && ev.risk.level !== 'none').reverse().slice(0, limit);
          send(res, 200, { total: alerts.length, alerts });
          return;
        }

        if (req.method === 'POST' && path === '/api/dlp') {
          let body;
          try { body = await readJson(req, res); } catch { send(res, 400, { error: 'invalid json' }); return; }
          if (!body || typeof body !== 'object' || Array.isArray(body)) { send(res, 400, { error: 'invalid body' }); return; }
          if (body.mode !== undefined && !['monitor', 'quarantine'].includes(body.mode)) {
            send(res, 400, { error: 'invalid mode' });
            return;
          }
          if (body.keywords !== undefined && (!Array.isArray(body.keywords) || !body.keywords.every((k) => typeof k === 'string'))) {
            send(res, 400, { error: 'invalid keywords' });
            return;
          }
          dlp = normalizeDlpRules(body, dlp);
          persistSettings();
          rescanAndPersist();
          addAudit('dlp_update', { enabled: dlp.enabled, mode: dlp.mode, keywordCount: dlp.keywords.length });
          send(res, 200, { dlp }, apiHeaders);
          return;
        }

        if (req.method === 'POST' && path === '/api/retention') {
          let body;
          try { body = await readJson(req, res); } catch { send(res, 400, { error: 'invalid json' }); return; }
          if (!body || typeof body !== 'object' || Array.isArray(body)) { send(res, 400, { error: 'invalid body' }); return; }
          const nextDays = body.retentionDays === undefined ? retentionDays : intInRange(body.retentionDays, 0, 3650, NaN);
          const nextMax = body.maxEvents === undefined ? maxEvents : intInRange(body.maxEvents, 10, 100_000, NaN);
          if (Number.isNaN(nextDays) || Number.isNaN(nextMax)) {
            send(res, 400, { error: 'retentionDays 0-3650, maxEvents 10-100000 olmali' });
            return;
          }
          retentionDays = nextDays;
          maxEvents = nextMax;
          const removedByRetention = purgeByRetention();
          const beforeCap = events.length;
          enforceCap();
          const removedByCap = beforeCap - events.length;
          persistSettings();
          try { rewriteDataFile(); } catch { /* bellekte tutarlı */ }
          addAudit('retention_update', {
            retentionDays, maxEvents, removed: removedByRetention + removedByCap,
          });
          send(res, 200, {
            retentionDays, maxEvents, count: events.length,
            removed: removedByRetention + removedByCap,
          }, apiHeaders);
          return;
        }

        if (req.method === 'GET' && path === '/api/audit') {
          const limit = Math.min(AUDIT_LIMIT, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100));
          send(res, 200, { entries: audit.slice(-limit).reverse() }, apiHeaders);
          return;
        }

        if (req.method === 'POST' && path === '/api/toggle') {
          let body;
          try {
            body = await readJson(req, res);
          } catch {
            send(res, 400, { error: 'invalid json' });
            return;
          }
          if (typeof body.stealth !== 'boolean') {
            send(res, 400, { error: 'stealth must be boolean' });
            return;
          }
          stealth = body.stealth;
          persistSettings();
          addAudit('stealth_toggle', { stealth });
          send(res, 200, { stealth });
          return;
        }

        if (req.method === 'POST' && path === '/api/allowlist') {
          let body;
          try {
            body = await readJson(req, res);
          } catch {
            send(res, 400, { error: 'invalid json' });
            return;
          }
          if (!Array.isArray(body.allowlist) || !body.allowlist.every((x) => typeof x === 'string')) {
            send(res, 400, { error: 'invalid allowlist' });
            return;
          }
          allowlist = body.allowlist.map((x) => x.trim()).filter(Boolean).slice(0, 500);
          persistSettings();
          addAudit('allowlist_update', { count: allowlist.length });
          send(res, 200, { allowlist });
          return;
        }

        if (req.method === 'POST' && path === '/api/clear') {
          events = [];
          seen.clear();
          writeFileSync(dataFile, '', 'utf8');
          pendingDrops = 0;
          addAudit('clear', {});
          send(res, 204);
          return;
        }

        if (req.method === 'GET' && path === '/api/export') {
          const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
          const hasFilter = ['q', 'chat', 'direction', 'risk', 'flagged'].some((key) => url.searchParams.has(key));
          // Dışa aktarım tüm eşleşen kayıtları kapsar (sayfa sınırı yok).
          const exportSet = hasFilter ? selectEvents(url.searchParams) : events;
          if (format === 'csv') {
            send(res, 200, toCsv(exportSet), {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': 'attachment; filename="capture.csv"',
              'cache-control': 'no-store',
            }, true);
          } else {
            send(res, 200, exportSet, {
              'content-disposition': 'attachment; filename="capture.json"',
              'cache-control': 'no-store',
            });
          }
          return;
        }
      }

      // Yönetim paneli: statik dosyalar, yalnızca /admin altı ve allowlist.
      // URL normalizasyonu ".." segmentlerini çözdüğü için ham path'i de denetle.
      if (req.method === 'GET' && (path === '/admin' || path.startsWith('/admin/'))) {
        if (/%2e|%2f|%5c|\.\.|\\/i.test(req.url || '')) {
          send(res, 403, { error: 'forbidden' });
          return;
        }
        const entry = STATIC_FILES[path];
        if (!entry) {
          send(res, 404, { error: 'not found' });
          return;
        }
        try {
          const body = readFileSync(`${PUBLIC_DIR}/${entry[0]}`);
          send(res, 200, body, {
            'content-type': entry[1],
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'referrer-policy': 'no-referrer',
            'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
            'cache-control': 'no-store',
          }, true);
        } catch {
          send(res, 404, { error: 'not found' });
        }
        return;
      }

      send(res, 404, { error: 'not found' });
    } catch (err) {
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
      else res.end();
    }
  });

  // SSE kalp atışı: uzun ömürlü bağlantıların boşta kalıp sızmasını önler.
  const heartbeat = setInterval(() => {
    for (const client of sseClients) {
      try {
        if (client.write(': ping\n\n') === false) {
          sseClients.delete(client);
          client.end();
        }
      } catch {
        sseClients.delete(client);
      }
    }
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref?.();

  // Saatlik saklama temizliği (testlerde süreci canlı tutmaz).
  const purgeTimer = setInterval(() => {
    const removed = purgeByRetention();
    if (removed > 0) {
      compactSoon(true);
      addAudit('retention_purge', { removed });
    }
  }, 3_600_000);
  purgeTimer.unref?.();

  return new Promise((resolve, reject) => {
    server.once('error', (err) => {
      clearInterval(heartbeat);
      clearInterval(purgeTimer);
      reject(err);
    });
    server.listen(port, host, () => {
      server.off('error', reject);
      const boundPort = server.address().port;
      let closed = false;
      resolve({
        port: boundPort,
        close: async () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          clearInterval(purgeTimer);
          for (const client of sseClients) client.end();
          sseClients.clear();
          await new Promise((done, fail) => server.close((err) => (err ? fail(err) : done())));
          server.closeIdleConnections?.();
        },
      });
    });
  });
}

// CLI: `node server/index.js` ile doğrudan başlatma (test import'larını etkilemez).
if (process.argv[1] && process.argv[1].endsWith('server/index.js')) {
  startServer({
    port: Number(process.env.LAB_PORT) || 8787,
    token: process.env.LAB_RELAY_TOKEN || 'lab-relay-token',
    panelToken: process.env.LAB_PANEL_TOKEN || 'lab-panel-token',
    retentionDays: Number(process.env.LAB_RETENTION_DAYS) || 30,
    maxEvents: Number(process.env.LAB_MAX_EVENTS) || 5000,
  }).then(({ port, close }) => {
    console.log(`Tuvis lab relay dinleniyor: http://127.0.0.1:${port}`);
    const shutdown = () => { close().finally(() => process.exit(0)); };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
