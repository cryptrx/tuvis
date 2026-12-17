// OSINT / Pentest Lab — uçtan uca smoke test (LAB / PENTEST ARTEFAKTI).
// Gerçek relay sunucusu + gerçek eklenti + yerel mock WhatsApp sayfası.
// Harici ağ/CDN yok: her şey 127.0.0.1 üzerinde. Playwright yalnızca test bağımlılığı.
//
// Kullanım: node tests/smoke.mjs
// Kurulum (bir kez): npm install -D playwright && npx playwright install chromium
//
// Not: eklenti ürün kodu (extension/) değiştirilmez. Test, eklentiyi geçici bir
// dizine kopyalar; kopyada yalnızca test yapılandırması yazılır (token/port/enabled),
// content_scripts eşlemesi loopback'e indirgenir ve enjeksiyonu kanıtlayan test-only
// bir marker betiği eklenir. Böylece repo içindeki ürün dosyaları kirlenmez.

import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { startServer } from '../server/index.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_SOURCE = path.join(ROOT, 'extension');
const MOCK_HTML = path.join(ROOT, 'tests', 'mock-whatsapp', 'index.html');

const RELAY_TOKEN = 'smoke-relay-token';
const PANEL_TOKEN = 'smoke-panel-token';
const POLL_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 100;

const MARKER = `// Yalnızca smoke test için enjeksiyon kanıtı (ürün kodu değil).
document.documentElement.setAttribute('data-smoke-extension-loaded', '1');
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Playwright'ı yerel bağımlılıktan veya global kurulumdan bulur. */
async function loadPlaywright() {
  const tried = [];
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(name);
      if (mod.chromium) return mod;
      tried.push(`${name} (chromium yok)`);
    } catch (err) {
      tried.push(`${name}: ${err.code || err.message}`);
    }
  }
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    for (const name of ['playwright', 'playwright-core']) {
      const entry = path.join(globalRoot, name, 'index.mjs');
      if (existsSync(entry)) {
        const mod = await import(pathToFileURL(entry).href);
        if (mod.chromium) return mod;
      }
    }
    tried.push(`global npm root (${globalRoot}): playwright yok`);
  } catch (err) {
    tried.push(`npm root -g: ${err.message}`);
  }
  throw new Error(
    'Playwright bulunamadı. Test bağımlılığını kurun:\n' +
    '  npm install -D playwright && npx playwright install chromium\n' +
    `Deneneilenler: ${tried.join('; ')}`,
  );
}

/** Mock WhatsApp sayfasını yalnızca loopback üzerinden sunar. */
function startMockPageServer() {
  const html = readFileSync(MOCK_HTML, 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
      });
      res.end(html);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => new Promise((done, fail) => server.close((err) => (err ? fail(err) : done()))),
      });
    });
  });
}

/** Eklentinin geçici test kopyasını oluşturur (ürün kodu değişmez). */
function makeTestExtension(baseDir, { relayUrl, enabled }) {
  const dir = path.join(baseDir, 'extension');
  cpSync(EXT_SOURCE, dir, { recursive: true });

  // Gerçek config dosyasının yerine test değerleri: setup.sh'in yaptığı token yazımı,
  // dinamik port ve senaryo için enabled bayrağı. Jitter testi hızlandırır.
  writeFileSync(
    path.join(dir, 'js', 'stealth-config.js'),
    'window.__LAB_CONFIG__ = ' + JSON.stringify({
      relayUrl,
      token: RELAY_TOKEN,
      enabled,
      jitterMs: [50, 200],
      allowlist: [],
    }) + ';\n',
    'utf8',
  );

  // Enjeksiyon kanıtı: devre dışı senaryosunun "eklenti hiç yüklenmedi" için
  // yanlış geçmesini engeller. Yalnızca geçici kopyada var.
  writeFileSync(path.join(dir, 'js', 'smoke-marker.js'), MARKER, 'utf8');

  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.content_scripts = [{
    js: ['js/stealth-config.js', 'js/stealth-content.js', 'js/smoke-marker.js'],
    matches: ['http://127.0.0.1/*'],
    run_at: 'document_end',
  }];
  delete manifest.update_url; // unpacked test yüklemesinde güncelleme kontrolü yok
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return dir;
}

async function getState(base) {
  const res = await fetch(`${base}/api/state`, { headers: { 'x-panel-token': PANEL_TOKEN } });
  assert.equal(res.status, 200, '/api/state 200 dönmeli');
  return res.json();
}

/** Belirtilen metin relay state'inde görünene kadar en fazla 3 sn yoklar. */
async function waitForEvent(base, needle, timeoutMs = POLL_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await getState(base);
    const found = last.events.find((e) => String(e.text || '').includes(needle));
    if (found) return found;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `${timeoutMs} ms içinde "${needle}" relay state'inde görünmedi ` +
    `(count=${last && last.count}, texts=${JSON.stringify((last && last.events || []).map((e) => e.text))})`,
  );
}

async function runScenario(chromium, { enabled, label }) {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'tuvis-smoke-'));
  let relay;
  let mockPage;
  let browser;

  try {
    relay = await startServer({
      host: '127.0.0.1',
      port: 0,
      token: RELAY_TOKEN,
      panelToken: PANEL_TOKEN,
      dataFile: path.join(tempDir, 'capture.jsonl'),
    });
    const base = `http://127.0.0.1:${relay.port}`;
    mockPage = await startMockPageServer();
    const extensionDir = makeTestExtension(tempDir, { relayUrl: base, enabled });

    const initial = await getState(base);
    assert.equal(initial.count, 0, 'senaryo başında kayıt olmamalı');

    try {
      // Playwright'ta uzantılar yalnızca kalıcı bağlamla (launchPersistentContext) yüklenir.
      browser = await chromium.launchPersistentContext(path.join(tempDir, 'profile'), {
        headless: true,
        channel: 'chromium', // yeni headless mod: uzantı yüklemeyi destekler
        args: [
          `--disable-extensions-except=${extensionDir}`,
          `--load-extension=${extensionDir}`,
          '--no-sandbox',
        ],
      });
    } catch (err) {
      throw new Error(
        `Chromium uzantıyla başlatılamadı (${err.message}). ` +
        'Kurulum: npx playwright install chromium',
      );
    }

    const context = browser;
    // Ağ gözlemi: loopback dışı bir origin'den yanıt alınırsa test başarısız olur.
    const externalResponses = [];
    const externalRequests = [];
    const isExternalUrl = (rawUrl) => {
      try {
        const u = new URL(rawUrl);
        return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '127.0.0.1';
      } catch {
        return false;
      }
    };
    context.on('request', (req) => {
      if (isExternalUrl(req.url())) externalRequests.push(req.url());
    });
    context.on('response', (res) => {
      if (isExternalUrl(res.url())) externalResponses.push(`${res.status()} ${res.url()}`);
    });

    const page = await context.newPage();
    await page.goto(mockPage.url, { waitUntil: 'load' });

    // Eklentinin gerçekten enjekte edildiğini kanıtla (yanlış-pozitif önleme).
    await page.waitForSelector('html[data-smoke-extension-loaded="1"]', { timeout: 3000 });
    assert.ok(
      await page.locator('[role="list"]').count() === 1,
      'mock sayfada [role="list"] chat listesi var',
    );

    // Enjeksiyon marker'ı yukarıda doğrulandı; outbox artık chrome.storage.local
    // olduğu için sayfa origin'inde açılacak bir DB yok. Kısa hazırlık beklemesi.
    await sleep(100);

    const needle = `smoke-${enabled ? 'on' : 'off'}-${Date.now()}`;
    await page.fill('#message-input', needle);
    await page.click('#add-message'); // gerçek buton tıklaması

    assert.equal(await page.evaluate(() => window.__lastAddedText), needle, 'buton mesajı DOM’a ekledi');
    const bubble = page.locator('[data-testid="message"]').filter({ hasText: needle });
    assert.equal(await bubble.count(), 1, 'eklenen balon data-testid="message" taşıyor');
    assert.equal(
      await bubble.getAttribute('data-pre-plain-text'),
      '[14:32, 17/12/2026] Smoke User:',
      'balon koleksiyoncuya özgü data-pre-plain-text taşıyor',
    );
    assert.equal(
      await bubble.evaluate((el) => el.parentElement.getAttribute('data-id')),
      'smoke-row-1',
      'ata düğüm data-id taşıyor',
    );

    const before = await getState(base);

    if (enabled) {
      const event = await waitForEvent(base, needle, POLL_TIMEOUT_MS);
      assert.equal(event.text, needle, 'yakalanan metin ekrana yazılan mesaj');
      assert.equal(event.chat, 'Smoke Test Sohbeti', 'sohbet adı header’dan çıkarıldı');
      assert.equal(event.from, 'Smoke User', 'gönderen data-pre-plain-text’ten çıkarıldı');
      assert.equal(event.direction, 'out', 'yön message-out sınıfından çıkarıldı');
      assert.equal(
        event.ts,
        new Date(2026, 11, 17, 14, 32, 0).toISOString(),
        'zaman damgası local saatten ISO UTC’ye parse edildi',
      );
      const after = await getState(base);
      assert.ok(after.count >= 1, 'stealth açıkken count >= 1');
      console.log(`${label}: PASS — count=${after.count}, event.text="${event.text}"`);
    } else {
      // Jitter üst sınırı (200 ms) + kuyruk/flush için makul bekleme.
      await sleep(1200);
      const after = await getState(base);
      assert.equal(after.count, before.count, 'stealth kapalıyken count değişmemeli');
      assert.equal(after.count, 0, 'stealth kapalıyken hiç kayıt oluşmamalı');
      console.log(`${label}: PASS — count=${after.count} (değişmedi)`);
    }

    assert.deepEqual(
      externalResponses,
      [],
      `loopback dışı origin'den yanıt alınmamalı (denenen: ${JSON.stringify(externalRequests)})`,
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (mockPage) await mockPage.close().catch(() => {});
    if (relay) await relay.close().catch(() => {});
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const mod = await loadPlaywright();
  const chromium = mod.chromium;
  const exe = chromium.executablePath();
  if (!existsSync(exe)) {
    throw new Error(
      `Chromium bulunamadı: ${exe}\nKurulum: npx playwright install chromium`,
    );
  }

  console.log('Task 5 smoke test — mock WhatsApp + gerçek relay + gerçek eklenti');
  await runScenario(chromium, { enabled: true, label: 'Senaryo 1 (stealth AÇIK)' });
  await runScenario(chromium, { enabled: false, label: 'Senaryo 2 (stealth KAPALI)' });
  console.log('SMOKE PASS — 2/2 senaryo');
}

main().catch((err) => {
  process.stderr.write(`SMOKE FAIL: ${err && err.stack ? err.stack : String(err)}\n`);
  process.exit(1);
});
