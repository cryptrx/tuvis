import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { startServer } from '../server/index.js';

const RELAY_TOKEN = 'relay-secret-token';
const PANEL_TOKEN = 'panel-secret-token';

function sampleEvent(extra = {}) {
  return {
    id: 'evt-1',
    ts: '2026-12-17T00:00:00.000Z',
    chat: 'Test Sohbeti',
    from: 'me',
    direction: 'out',
    text: 'merhaba dünya',
    ...extra,
  };
}

function readLines(file) {
  if (!existsSync(file)) return [];
  const content = readFileSync(file, 'utf8').trim();
  return content === '' ? [] : content.split('\n');
}

async function withServer(fn) {
  const dir = mkdtempSync(`${tmpdir()}/tuvis-relay-`);
  const dataFile = `${dir}/capture.jsonl`;
  const server = await startServer({
    host: '127.0.0.1',
    port: 0,
    token: RELAY_TOKEN,
    panelToken: PANEL_TOKEN,
    dataFile,
  });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    await fn({ base, dataFile });
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function postEvent(base, event, token = RELAY_TOKEN) {
  return fetch(`${base}/relay/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(event),
  });
}

test('POST /relay/events: geçersiz/eksik token 401 ve kayıt yazılmaz', async () => {
  await withServer(async ({ base, dataFile }) => {
    const wrong = await postEvent(base, sampleEvent(), 'WRONG');
    assert.equal(wrong.status, 401);

    const missing = await fetch(`${base}/relay/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(sampleEvent()),
    });
    assert.equal(missing.status, 401);

    assert.equal(readLines(dataFile).length, 0);
  });
});

test('POST /relay/events: geçerli token 204 ve sha256 alanlı 1 satır', async () => {
  await withServer(async ({ base, dataFile }) => {
    const res = await postEvent(base, sampleEvent());
    assert.equal(res.status, 204);

    const lines = readLines(dataFile);
    assert.equal(lines.length, 1);
    const record = JSON.parse(lines[0]);
    assert.ok(record.id, 'id alanı var');
    assert.ok(record.ts, 'ts alanı var');
    assert.ok(record.source, 'source alanı var');
    assert.match(record.sha256, /^[a-f0-9]{64}$/);
  });
});

test('GET /api/state: panel token olmadan 401, token ile {stealth:true,count:1}', async () => {
  await withServer(async ({ base }) => {
    const unauthorized = await fetch(`${base}/api/state`);
    assert.equal(unauthorized.status, 401);

    await postEvent(base, sampleEvent());

    const res = await fetch(`${base}/api/state`, {
      headers: { 'x-panel-token': PANEL_TOKEN },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.stealth, true);
    assert.equal(body.count, 1);
    assert.ok(Array.isArray(body.events));
  });
});

test('POST /api/toggle {stealth:false} sonrası state stealth:false', async () => {
  await withServer(async ({ base }) => {
    const res = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-panel-token': PANEL_TOKEN,
      },
      body: JSON.stringify({ stealth: false }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { stealth: false });

    const state = await fetch(`${base}/api/state`, {
      headers: { 'x-panel-token': PANEL_TOKEN },
    });
    assert.equal((await state.json()).stealth, false);
  });
});

test('Store: authorization alanını [REDACTED] yaparak yazar', async () => {
  await withServer(async ({ base, dataFile }) => {
    const secret = 'Bearer super-secret-xyz';
    await postEvent(base, sampleEvent({ authorization: secret }));

    const raw = readFileSync(dataFile, 'utf8');
    assert.ok(raw.includes('[REDACTED]'), 'redaction yazıldı');
    assert.ok(!raw.includes(secret), 'ham gizli değer yazılmadı');

    const record = JSON.parse(readLines(dataFile)[0]);
    assert.equal(record.authorization, '[REDACTED]');
  });
});

test('GET /api/export?format=csv: ham CSV döner (JSON string literal değil)', async () => {
  await withServer(async ({ base }) => {
    await postEvent(base, sampleEvent());

    const res = await fetch(`${base}/api/export?format=csv`, {
      headers: { 'x-panel-token': PANEL_TOKEN },
    });
    assert.equal(res.status, 200);
    const text = await res.text();

    assert.equal(text[0], 'i', 'başta JSON tırnağı yok');
    assert.ok(!text.startsWith('"'), 'JSON string literal değil');
    assert.ok(text.includes('\n'), 'gerçek satır sonu var (\\n dizgesi değil)');

    const rows = text.trim().split('\n');
    assert.equal(rows.length, 2, 'başlık + 1 kayıt satırı');
    assert.equal(rows[0], 'id,ts,source,chat,from,direction,text,sha256');
    assert.equal(rows[1].split(',').length, 8, 'CSV satırı 8 kolon');
    assert.equal(rows[1].split(',')[3], 'Test Sohbeti');
  });
});

test('Büyük POST gövdesi (>1MB): 400, kayıt yok ve bağlantı kapatılır', async () => {
  await withServer(async ({ base, dataFile }) => {
    const url = new URL(base);
    const result = await new Promise((resolve, reject) => {
      let status;
      let ended = false;
      let closed = false;
      let timer;
      const done = () => {
        if (ended && closed) {
          clearTimeout(timer);
          resolve({ status, closed });
        }
      };
      const req = http.request(
        {
          host: '127.0.0.1',
          port: Number(url.port),
          method: 'POST',
          path: '/relay/events',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${RELAY_TOKEN}`,
          },
        },
        (res) => {
          status = res.statusCode;
          res.socket.once('close', () => {
            closed = true;
            done();
          });
          res.resume();
          res.on('end', () => {
            ended = true;
            done();
          });
        },
      );
      req.on('error', (err) => {
        if (status === undefined) reject(err);
      });
      // 1.000.100 bayt: sınırı geçen, tek seferde yazılan geçerli bir JSON string.
      req.end(`"${'a'.repeat(1_000_098)}"`);

      // Güvenlik: bağlantı kapanmazsa test askıda kalmasın.
      timer = setTimeout(() => resolve({ status, closed: false }), 3000);
    });

    assert.equal(result.status, 400);
    assert.equal(result.closed, true, 'sunucu bağlantıyı kapattı');
    assert.equal(readLines(dataFile).length, 0, 'kayıt yazılmadı');
  });
});

test('CORS: OPTIONS /relay/events preflight 204 ve izin başlıkları; POST yanıtında ACAO var', async () => {
  await withServer(async ({ base }) => {
    const pre = await fetch(`${base}/relay/events`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://127.0.0.1:12345',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.match(pre.headers.get('access-control-allow-headers') || '', /authorization/i);
    assert.match(pre.headers.get('access-control-allow-methods') || '', /POST/i);

    const post = await fetch(`${base}/relay/events`, {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:12345',
        'content-type': 'application/json',
        authorization: `Bearer ${RELAY_TOKEN}`,
      },
      body: JSON.stringify({ id: 'c1', ts: '2026-12-17T00:00:00.000Z', chat: 'C', from: 'F', direction: 'in', text: 'cors' }),
    });
    assert.equal(post.status, 204);
    assert.equal(post.headers.get('access-control-allow-origin'), '*');
  });
});

test('Stealth kapısı: stealth=false iken geçerli POST 204 ama kayıt yok; true olunca kaydedilir', async () => {
  await withServer(async ({ base, dataFile }) => {
    const off = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': PANEL_TOKEN },
      body: JSON.stringify({ stealth: false }),
    });
    assert.equal(off.status, 200);

    const dropped = await postEvent(base, sampleEvent({ id: 'drop-1' }));
    assert.equal(dropped.status, 204);
    assert.equal(readLines(dataFile).length, 0);
    let state = await fetch(`${base}/api/state`, { headers: { 'x-panel-token': PANEL_TOKEN } });
    assert.equal((await state.json()).count, 0);

    const on = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': PANEL_TOKEN },
      body: JSON.stringify({ stealth: true }),
    });
    assert.equal(on.status, 200);

    const stored = await postEvent(base, sampleEvent({ id: 'keep-1' }));
    assert.equal(stored.status, 204);
    assert.equal(readLines(dataFile).length, 1);
    state = await fetch(`${base}/api/state`, { headers: { 'x-panel-token': PANEL_TOKEN } });
    assert.equal((await state.json()).count, 1);
  });
});

test('Allowlist depolama filtresi: listede olmayan sohbet 204 ile düşer, listedeki kaydedilir', async () => {
  await withServer(async ({ base, dataFile }) => {
    const unauth = await fetch(`${base}/api/allowlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allowlist: ['A'] }),
    });
    assert.equal(unauth.status, 401);

    const set = await fetch(`${base}/api/allowlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': PANEL_TOKEN },
      body: JSON.stringify({ allowlist: [' İzinli Sohbet '] }),
    });
    assert.equal(set.status, 200);
    assert.deepEqual(await set.json(), { allowlist: ['İzinli Sohbet'] });

    const dropped = await postEvent(base, sampleEvent({ id: 'not-allowed', chat: 'Yasak Sohbet' }));
    assert.equal(dropped.status, 204);
    assert.equal(readLines(dataFile).length, 0);

    const stored = await postEvent(base, sampleEvent({ id: 'allowed', chat: 'İzinli Sohbet' }));
    assert.equal(stored.status, 204);
    assert.equal(readLines(dataFile).length, 1);

    const stateRes = await fetch(`${base}/api/state`, { headers: { 'x-panel-token': PANEL_TOKEN } });
    assert.equal(stateRes.status, 200);
    assert.deepEqual((await stateRes.json()).allowlist, ['İzinli Sohbet']);
  });
});
