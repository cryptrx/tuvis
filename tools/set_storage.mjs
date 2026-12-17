// OSINT / Pentest Lab — CDP üzerinden eklenti storage'ına base_url yazar.
// LAB / PENTEST ARTEFAKTI. Harici bağımlılık yok: global fetch + WebSocket (Node 22+).
// Kullanım: node tools/set_storage.mjs   (CDP_URL ile CDP uç noktası değiştirilebilir)
const CDP_URL = (process.env.CDP_URL || 'http://127.0.0.1:9222').replace(/\/$/, '');
// setup.sh LAB_PORT ile başka port kullanıyorsa LAB_BASE_URL ile geçirir.
const BASE_URL = (process.env.LAB_BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

async function listTargets() {
  const res = await fetch(`${CDP_URL}/json/list`);
  if (!res.ok) throw new Error(`CDP hedef listesi alınamadı: HTTP ${res.status}`);
  return res.json();
}

function pickTarget(targets) {
  return (
    targets.find((t) => (t.url || '').startsWith('chrome-extension://')) ||
    targets.find((t) => t.type === 'service_worker' && /background/i.test(t.url || '')) ||
    targets.find((t) => t.type === 'service_worker')
  );
}

function evaluate(wsUrl, expression, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { reject(e); return; }
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('CDP zaman aşımı'));
    }, timeoutMs);
    const finish = (fn, value) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      fn(value);
    };
    ws.onopen = () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true },
      }));
    };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.id !== 1) return;
      if (msg.error) return finish(reject, new Error(JSON.stringify(msg.error)));
      if (msg.result && msg.result.exceptionDetails) {
        return finish(reject, new Error(msg.result.exceptionDetails.text || 'evaluation exception'));
      }
      finish(resolve, msg.result && msg.result.result && msg.result.result.value);
    };
    ws.onerror = () => finish(reject, new Error('CDP WebSocket hatası'));
  });
}

async function main() {
  const targets = await listTargets();
  const target = pickTarget(targets);
  if (!target || !target.webSocketDebuggerUrl) {
    throw new Error('Eklenti CDP hedefi bulunamadı — Chrome --remote-debugging-port ile açık olmalı');
  }
  const expression = `new Promise(function (resolve) {
    chrome.storage.sync.set({ base_url: ${JSON.stringify(BASE_URL)} }, function () {
      chrome.storage.sync.get('base_url', function (o) {
        resolve(o && o.base_url === ${JSON.stringify(BASE_URL)} ? 'base_url set' : 'base_url mismatch');
      });
    });
  })`;
  const result = await evaluate(target.webSocketDebuggerUrl, expression);
  if (result !== 'base_url set') {
    throw new Error(`base_url doğrulanamadı: ${String(result)}`);
  }
  process.stdout.write('base_url set\n');
}

main().catch((err) => {
  process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
  process.exit(1);
});
