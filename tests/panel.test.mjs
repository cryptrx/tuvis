import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { startServer } from '../server/index.js';

const PANEL_TOKEN = 'panel-secret-token';

async function withServer(fn) {
  const dir = mkdtempSync(`${tmpdir()}/tuvis-panel-`);
  const server = await startServer({
    host: '127.0.0.1',
    port: 0,
    token: 'relay-secret-token',
    panelToken: PANEL_TOKEN,
    dataFile: `${dir}/capture.jsonl`,
  });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    await fn({ base });
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// Ham path'i olduğu gibi gönderir (fetch/URL ".." segmentlerini normalleştirdiği için).
function rawGet(base, path) {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: Number(url.port), method: 'GET', path },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('GET /admin: 200 HTML ve stealth-toggle / capture-table öğeleri', async () => {
  await withServer(async ({ base }) => {
    const res = await fetch(`${base}/admin`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('id="stealth-toggle"'), 'stealth toggle var');
    assert.ok(html.includes('id="capture-table"'), 'capture tablosu var');
  });
});

test('GET /admin/app.js ve /admin/style.css: 200 ve doğru MIME', async () => {
  await withServer(async ({ base }) => {
    const js = await fetch(`${base}/admin/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /javascript/);
    const code = await js.text();
    assert.ok(code.includes('sessionStorage'), 'token sessionStorage içinde tutuluyor');
    assert.ok(code.includes("EventSource('/events')"), 'SSE bağlantısı var');
    assert.ok(code.includes('120'), 'metin 120 karaktere kırpılıyor');

    const css = await fetch(`${base}/admin/style.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') || '', /text\/css/);
  });
});

test('Statik servis yalnızca public altı: path traversal 403/404', async () => {
  await withServer(async ({ base }) => {
    for (const path of [
      '/admin/../server/index.js',
      '/admin/%2e%2e/index.js',
      '/admin/..%2findex.js',
      '/admin/..%5cindex.js',
    ]) {
      const res = await rawGet(base, path);
      assert.ok(
        res.status === 403 || res.status === 404,
        `${path} reddedildi (status ${res.status})`,
      );
      assert.ok(!res.body.includes('startServer'), `${path} sunucu kaynağını sızdırmıyor`);
    }
  });
});

test('Statik routelar Task 2 sözleşmesini bozmuyor', async () => {
  await withServer(async ({ base }) => {
    assert.equal((await fetch(`${base}/relay/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/state`)).status, 401);
    const ok = await fetch(`${base}/api/state`, { headers: { 'x-panel-token': PANEL_TOKEN } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).stealth, true);
  });
});

test('Panel v2: DLP, ayarlar, olay filtresi ve denetim öğeleri HTML\'de var', async () => {
  await withServer(async ({ base }) => {
    const html = await (await fetch(`${base}/admin`)).text();
    for (const id of [
      'stat-flagged', 'stat-chats', 'risk-breakdown', 'hourly-chart', 'top-chats-body',
      'filter-q', 'filter-chat', 'filter-risk', 'filter-direction', 'filter-flagged',
      'prev-page-btn', 'next-page-btn', 'dlp-enabled', 'dlp-mode', 'dlp-keywords',
      'dlp-save-btn', 'dlp-alerts-body', 'retention-days', 'max-events',
      'retention-save-btn', 'audit-body', 'audit-refresh-btn',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `${id} öğesi var`);
    }
    const js = await (await fetch(`${base}/admin/app.js`)).text();
    for (const endpoint of ['/api/events', '/api/dlp', '/api/dlp/alerts', '/api/retention', '/api/audit', '/api/export']) {
      assert.ok(js.includes(endpoint), `app.js ${endpoint} çağırıyor`);
    }
    assert.ok(!js.includes('innerHTML'), 'innerHTML kullanılmıyor (XSS güvenli)');
  });
});
