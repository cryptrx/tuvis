import { test } from 'node:test';
import assert from 'node:assert/strict';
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
