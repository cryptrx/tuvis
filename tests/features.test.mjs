import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { startServer } from '../server/index.js';

const RELAY_TOKEN = 'relay-secret-token';
const PANEL_TOKEN = 'panel-secret-token';

function readLines(file) {
  if (!existsSync(file)) return [];
  const content = readFileSync(file, 'utf8').trim();
  return content === '' ? [] : content.split('\n');
}

function newDir() {
  return mkdtempSync(`${tmpdir()}/tuvis-features-`);
}

async function boot(dir, extra = {}) {
  const server = await startServer({
    host: '127.0.0.1',
    port: 0,
    token: RELAY_TOKEN,
    panelToken: PANEL_TOKEN,
    dataFile: `${dir}/capture.jsonl`,
    ...extra,
  });
  return { server, base: `http://127.0.0.1:${server.port}` };
}

async function postEvent(base, event, token = RELAY_TOKEN) {
  return fetch(`${base}/relay/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(event),
  });
}

async function panel(base, method, path, body) {
  const headers = { 'x-panel-token': PANEL_TOKEN };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* CSV vb. */ }
  return { status: res.status, json, text, headers: res.headers };
}

function event(extra = {}) {
  return {
    id: `evt-${Math.random().toString(36).slice(2)}`,
    ts: new Date().toISOString(),
    chat: 'Test',
    from: 'me',
    direction: 'out',
    text: 'merhaba',
    ...extra,
  };
}

test('Ayarlar kalıcı: stealth, allowlist, DLP ve saklama yeniden başlatmada korunur', async () => {
  const dir = newDir();
  try {
    let { server, base } = await boot(dir);
    assert.equal((await panel(base, 'POST', '/api/toggle', { stealth: false })).status, 200);
    assert.equal((await panel(base, 'POST', '/api/allowlist', { allowlist: ['A', 'B'] })).status, 200);
    assert.equal((await panel(base, 'POST', '/api/dlp', { mode: 'quarantine', keywords: ['gizli'] })).status, 200);
    assert.equal((await panel(base, 'POST', '/api/retention', { retentionDays: 7, maxEvents: 100 })).status, 200);
    await server.close();

    ({ server, base } = await boot(dir));
    try {
      const state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.stealth, false);
      assert.deepEqual(state.allowlist, ['A', 'B']);
      assert.equal(state.settings.dlp.mode, 'quarantine');
      assert.deepEqual(state.settings.dlp.keywords, ['gizli']);
      assert.equal(state.settings.retentionDays, 7);
      assert.equal(state.settings.maxEvents, 100);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Saklama: retentionDays eski kayıtları temizler, maxEvents en eskileri düşürür', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir, { retentionDays: 30, maxEvents: 10 });
    try {
      const now = Date.now();
      await postEvent(base, event({ id: 'old', ts: new Date(now - 10 * 86400000).toISOString() }));
      await postEvent(base, event({ id: 'fresh', ts: new Date(now - 1000).toISOString() }));
      await postEvent(base, event({ id: 'future', ts: new Date(now + 1000).toISOString() }));

      let res = await panel(base, 'POST', '/api/retention', { retentionDays: 7 });
      assert.equal(res.status, 200);
      assert.equal(res.json.removed, 1);
      assert.equal(res.json.count, 2);

      for (let i = 0; i < 12; i++) {
        await postEvent(base, event({ id: `bulk-${i}` }));
      }
      const state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.count, 10, 'bellek maxEvents ile sınırlı');
      assert.equal(state.events.some((e) => e.id === 'fresh'), false, 'en eski kayıt düştü');
      assert.equal(state.events.some((e) => e.id === 'bulk-11'), true, 'en yeni kayıt duruyor');
      assert.ok(readLines(`${dir}/capture.jsonl`).length >= 10);
    } finally {
      await server.close();
    }
    // Yeniden başlatma: dosyadaki fazlalık kırpılır, bellek yine sınırlı.
    const second = await boot(dir);
    try {
      const state = (await panel(second.base, 'GET', '/api/state')).json;
      assert.equal(state.count, 10);
      assert.equal(readLines(`${dir}/capture.jsonl`).length, 10, 'başlangıçta dosya kompaktlanır');
    } finally {
      await second.server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Tekrarlayan olay (aynı id) idempotent: tek satır, tek kayıt', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      const ev = event({ id: 'same-id' });
      assert.equal((await postEvent(base, ev)).status, 204);
      const dup = await postEvent(base, ev);
      assert.equal(dup.status, 204);
      assert.equal(dup.headers.get('x-dlp-risk'), 'duplicate');
      const state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.count, 1);
      assert.equal(readLines(`${dir}/capture.jsonl`).length, 1);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Girdi doğrulama: nesne olmayan, eksik/yanlış alan ve aşırı uzun metin 400', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      const bad = [
        'just-a-string',
        [1, 2, 3],
        { chat: 'A' },
        { text: 123 },
        { text: 'x', direction: 'sideways' },
        { text: 'x', chat: 'c'.repeat(300) },
        { text: 'x'.repeat(20001) },
      ];
      for (const body of bad) {
        const res = await postEvent(base, body);
        assert.equal(res.status, 400, `reddedilmeli: ${JSON.stringify(body).slice(0, 50)}`);
      }
      const state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.count, 0);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Kayıt arama/filtre/sayfalama ve tek kayıt silme', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      await postEvent(base, event({ id: 'e1', chat: 'Aile', direction: 'in', text: 'alpha bir' }));
      await postEvent(base, event({ id: 'e2', chat: 'İş', direction: 'out', text: 'beta iki' }));
      await postEvent(base, event({ id: 'e3', chat: 'Aile', direction: 'out', text: 'gamma TCKN 10000000146' }));

      let res = await panel(base, 'GET', '/api/events?limit=2&offset=0');
      assert.equal(res.json.total, 3);
      assert.equal(res.json.events.length, 2);
      assert.equal(res.json.events[0].id, 'e3', 'en yeni önce');

      res = await panel(base, 'GET', `/api/events?q=${encodeURIComponent('ALPHA')}`);
      assert.deepEqual(res.json.events.map((e) => e.id), ['e1']);

      res = await panel(base, 'GET', `/api/events?chat=${encodeURIComponent('Aile')}&direction=out`);
      assert.deepEqual(res.json.events.map((e) => e.id), ['e3']);

      res = await panel(base, 'GET', '/api/events?risk=medium');
      assert.deepEqual(res.json.events.map((e) => e.id), ['e3']);
      res = await panel(base, 'GET', '/api/events?flagged=1');
      assert.deepEqual(res.json.events.map((e) => e.id), ['e3']);

      const alerts = await panel(base, 'GET', '/api/dlp/alerts');
      assert.equal(alerts.status, 200);
      assert.equal(alerts.json.alerts.length, 1);
      assert.equal(alerts.json.alerts[0].risk.findings[0].type, 'tckn');

      const del = await panel(base, 'DELETE', '/api/events/e2');
      assert.equal(del.status, 204);
      assert.equal((await panel(base, 'DELETE', '/api/events/missing')).status, 404);
      const state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.count, 2);
      assert.equal(readLines(`${dir}/capture.jsonl`).length, 2);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DLP: monitor işaretler, quarantine kaydetmez, kural değişince mevcut kayıtlar yeniden taranır', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      await panel(base, 'POST', '/api/dlp', { enabled: true, mode: 'quarantine', keywords: [] });
      const blocked = await postEvent(base, event({ id: 'q1', text: 'TCKN 10000000146' }));
      assert.equal(blocked.status, 204);
      assert.equal(blocked.headers.get('x-dlp-risk'), 'quarantined');
      assert.equal((await panel(base, 'GET', '/api/state')).json.count, 0);

      await panel(base, 'POST', '/api/dlp', { mode: 'monitor', keywords: ['gizli'] });
      const stored = await postEvent(base, event({ id: 'm1', text: 'bu GİZLİ bir not' }));
      assert.equal(stored.headers.get('x-dlp-risk'), 'medium');
      let state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.count, 1);
      assert.equal(state.events[0].risk.level, 'medium');

      await panel(base, 'POST', '/api/dlp', { keywords: ['merhaba'] });
      state = (await panel(base, 'GET', '/api/state')).json;
      assert.equal(state.events[0].risk.level, 'none', 'eski kayıt yeni kuralla yeniden tarandı');

      assert.equal((await panel(base, 'POST', '/api/dlp', { mode: 'nope' })).status, 400);
      assert.equal((await panel(base, 'POST', '/api/dlp', { keywords: 'gizli' })).status, 400);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Denetim izi: panel eylemleri sırayla ve sırsız (maskeli) kaydedilir', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      await panel(base, 'POST', '/api/toggle', { stealth: false });
      await panel(base, 'POST', '/api/allowlist', { allowlist: ['A'] });
      await panel(base, 'POST', '/api/retention', { retentionDays: 14, maxEvents: 500 });
      await panel(base, 'POST', '/api/dlp', { keywords: ['sifre123'] });
      await panel(base, 'POST', '/api/clear');

      const res = await panel(base, 'GET', '/api/audit?limit=50');
      assert.equal(res.status, 200);
      const actions = res.json.entries.map((e) => e.action);
      for (const expected of ['clear', 'dlp_update', 'retention_update', 'allowlist_update', 'stealth_toggle', 'server_start']) {
        assert.ok(actions.includes(expected), `${expected} denetimde olmalı`);
      }
      assert.equal(actions[0], 'clear', 'en yeni önce');
      const raw = readFileSync(`${dir}/audit.jsonl`, 'utf8');
      assert.ok(!raw.includes('sifre123'), 'DLP anahtar kelimesi denetim dosyasına yazılmaz');
      assert.ok(raw.includes('"keywordCount":1'));

      const bad = await panel(base, 'POST', '/api/retention', { retentionDays: -5 });
      assert.equal(bad.status, 400);
      const badToggle = await panel(base, 'POST', '/api/toggle', { stealth: 'yes' });
      assert.equal(badToggle.status, 400);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Filtreli dışa aktarım: q yalnızca eşleşen kayıtları verir; sağlık ucu sürüm/bellek bildirir', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      await postEvent(base, event({ id: 'x1', text: 'alpha kayıt' }));
      await postEvent(base, event({ id: 'x2', text: 'beta kayıt' }));
      const res = await panel(base, 'GET', '/api/export?format=json&q=alpha');
      assert.deepEqual(res.json.map((e) => e.id), ['x1']);

      const health = await (await fetch(`${base}/relay/health`)).json();
      assert.equal(health.ok, true);
      assert.equal(health.version, '2.0.0');
      assert.equal(typeof health.memory.rssMb, 'number');
      assert.equal(health.events, 2);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SSE: geçersiz token 401, geçerli token ile akış açılır ve olay yayınlanır', async () => {
  const dir = newDir();
  try {
    const { server, base } = await boot(dir);
    try {
      assert.equal((await fetch(`${base}/events?token=wrong`)).status, 401);

      const controller = new AbortController();
      const streamRes = await fetch(`${base}/events?token=${PANEL_TOKEN}`, { signal: controller.signal });
      assert.equal(streamRes.status, 200);
      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const readUntil = async (needle) => {
        const deadline = Date.now() + 2000;
        while (!buffer.includes(needle) && Date.now() < deadline) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
        }
      };
      await readUntil(': connected');
      await postEvent(base, event({ id: 'sse-1', text: 'canlı' }));
      await readUntil('"id":"sse-1"');
      assert.ok(buffer.includes('"id":"sse-1"'));
      controller.abort();
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
