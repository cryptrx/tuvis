// OSINT / Pentest Lab — yerel relay sunucusu çekirdeği.
// LAB / PENTEST ARTEFAKTI — yalnızca loopback, harici ağ yok, harici bağımlılık yok.
import http from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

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

/** Token benzeri alanları ve Bearer değerlerini maskeler. */
function redact(value) {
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

function loadExisting(file) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

const MAX_BODY_BYTES = 1_000_000;

// `raw=true`: gövde zaten serileştirilmiş (CSV gibi) olduğunda JSON.stringify uygulanmaz.
function send(res, status, body, headers = {}, raw = false) {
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
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (tooLarge) return; // sınır aşıldı: daha fazla biriktirme, parçaları at
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        tooLarge = true;
        raw = ''; // tamponu hemen serbest bırak
        reject(new Error('payload too large'));
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(raw.trim() === '' ? {} : JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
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
  } = options;

  ensureParentDir(dataFile);

  let stealth = true;
  let allowlist = [];
  const events = loadExisting(dataFile);
  const sseClients = new Set();

  const authOk = (req) => req.headers.authorization === `Bearer ${token}`;
  const panelOk = (req) => req.headers['x-panel-token'] === panelToken;

  const broadcast = (record) => {
    const payload = `data: ${JSON.stringify(record)}\n\n`;
    for (const client of sseClients) client.write(payload);
  };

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
        send(res, 200, { ok: true });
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
        let event;
        try {
          event = await readJson(req, res);
        } catch {
          send(res, 400, { error: 'invalid json' }, relayCors);
          return;
        }

        // Depolama kapısı: stealth kapalıysa veya allowlist dolu ve sohbet
        // listede değilse doğrulanmış istek 204 döner ama kayıt yazılmaz/yayınlanmaz.
        if (!stealth || (allowlist.length > 0 && !allowlist.includes(event.chat))) {
          send(res, 204, undefined, relayCors);
          return;
        }

        const record = redact({
          ...event,
          id: event.id ?? createHash('sha256').update(JSON.stringify(event)).digest('hex').slice(0, 16),
          ts: event.ts ?? new Date().toISOString(),
          source: event.source ?? 'relay',
        });
        const { sha256: _ignored, ...forHash } = record;
        record.sha256 = createHash('sha256').update(JSON.stringify(forHash)).digest('hex');

        appendFileSync(dataFile, `${JSON.stringify(record)}\n`, 'utf8');
        events.push(record);
        broadcast(record);
        send(res, 204, undefined, relayCors);
        return;
      }

      if (req.method === 'GET' && path === '/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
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

        if (req.method === 'GET' && path === '/api/state') {
          send(res, 200, { stealth, allowlist, count: events.length, events });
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
          stealth = Boolean(body.stealth);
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
          allowlist = body.allowlist.map((x) => x.trim()).filter(Boolean);
          send(res, 200, { allowlist });
          return;
        }

        if (req.method === 'POST' && path === '/api/clear') {
          events.length = 0;
          writeFileSync(dataFile, '', 'utf8');
          send(res, 204);
          return;
        }

        if (req.method === 'GET' && path === '/api/export') {
          const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
          if (format === 'csv') {
            send(res, 200, toCsv(events), {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': 'attachment; filename="capture.csv"',
            }, true);
          } else {
            send(res, 200, events, {
              'content-disposition': 'attachment; filename="capture.json"',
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

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const boundPort = server.address().port;
      resolve({
        port: boundPort,
        close: async () => {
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
  startServer({}).then(({ port }) => {
    console.log(`Tuvis lab relay dinleniyor: http://127.0.0.1:${port}`);
  });
}
