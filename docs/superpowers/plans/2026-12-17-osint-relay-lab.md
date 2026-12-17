# OSINT Relay Lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kullanıcının kendi hesabı/makinesinde çalışan, gizli (stealth) mesaj toplamayı yerel bir CRM'e aktaran ve yönetim paneliyle denetlenen bir pentest lab'ı kurmak.

**Architecture:** Orijinal derlenmiş MV3 eklentisi korunur; lab kopyasında (1) `onMessageExternal` dinleyicisi kaldırılır, (2) `.map` dosyaları silinir, (3) manifest'in content script'i görünür Tuvis UI'ı yerineminimal bir stealth scraper'a yönlendirilir. Tüm trafik `127.0.0.1:8787` üzerindeki bağımlılıksız Node relay'e gider; panel aynı sunucuda statik olarak servis edilir.

**Tech Stack:** Node 26 (node:http, node:fs, node:test), Chrome MV3 (unpacked), Playwright (yalnızca test), statik HTML/CSS/JS panel.

**Spec:** `/tmp/opencode/tuvis-lab-design.md`

## Global Constraints

- Yalnızca `127.0.0.1` dinleme; harici host'a istek yok (varlığı belli eden `assets.whatslly.com` istekleri manifest'ten kaldırılır).
- Harici npm bağımlılığı yok (`npm install` çalıştırılmaz).
- Orijinal kaynak dizini `/media/mobbing2tb/Whatsapp/tuvis_for_whatsapp` **değiştirilmez**; lab `/home/x/tuvis-osint-lab` altında.
- Stealth mod açıkken: DOM yazımı yok, `console.*` yok, bildirim yok, `beforeunload` uyarısı yok.
- Her kayıt `id`, `ts`, `source`, `sha256` alanlarını taşır (zincir-of-custody).
- Token benzeri değerler log'a/panel ekranına yazılmaz (redaction).

## Review Focus

- Kötü/eksik `Authorization` başlığı → relay 401 dönmeli, kayıt yazılmamalı. (Task 2)
- Panel token'ı olmadan `/api/state` → 401. (Task 2)
- Boş/çok uzun mesaj metni → panelde kırpılmalı, JSON bozulmamalı. (Task 3)
- Eklenti `base_url`'i localhost dışında kaldığında → harici istek olmamalı; setup bunu doğrulamalı. (Task 4/6)
- Stealth mod kapalıyken → hiçbir kayıt oluşmamalı. (Task 5)

---

### Task 1: Lab iskeleti ve kapsam belgesi

**Files:**
- Create: `/home/x/tuvis-osint-lab/docs/RULES_OF_ENGAGEMENT.md`
- Create: `/home/x/tuvis-osint-lab/README.md` (iskelet; Task 6'da tamamlanır)
- Create: `/home/x/tuvis-osint-lab/server/data/.gitkeep`

**Interfaces:**
- Produces: lab kök dizini ve belgeler.

- [ ] **Step 1:** `RULES_OF_ENGAGEMENT.md` dosyasına şunları yaz: kapsam = kullanıcının kendi makinesi/Chrome profili/WhatsApp hesabı; yasak = başka hesap veya cihaza kurulum, dağıtım; başlangıç/bitiş tarihi alanları; veri saklama ve temizlik maddesi; "bu bir saldırı simülasyonudur" ifadesi.
- [ ] **Step 2:** `README.md`'e başlık, amaç ve dizin listesini koy (komutlar Task 6'da eklenir).
- [ ] **Step 3:** Doğrula: `find /home/x/tuvis-osint-lab -maxdepth 3 -type f` çıktısında 3 dosya görünüyor.

---

### Task 2: Relay sunucusu çekirdeği

**Files:**
- Create: `/home/x/tuvis-osint-lab/server/index.js`
- Test: `/home/x/tuvis-osint-lab/tests/server.test.mjs`

**Interfaces:**
- Produces: `startServer({host, port, token, panelToken, dataFile}) -> Promise<{ close(): Promise<void>, port: number }>`
- Produces endpoint'ler:
  - `POST /relay/events` — `Authorization: Bearer <token>`, JSON `{id,ts,chat,from,direction,text}` → 204
  - `GET /relay/health` → 200 `{ok:true}`
  - `GET /events` — SSE, her yeni kayıt için `data: <json>\n\n`
  - `GET /api/state` — `x-panel-token` başlığı, → `{stealth, count, events:[...]}`
  - `POST /api/toggle` — `x-panel-token`, JSON `{stealth:boolean}` → 200 `{stealth}`
  - `POST /api/clear` — `x-panel-token`, → 204
  - `GET /api/export?format=json|csv` — `x-panel-token`, → dosya indirme

- [ ] **Step 1: Write failing tests** — `tests/server.test.mjs` içinde `node:test` ile:
  - `POST /relay/events` geçersiz token ile 401 ve `capture.jsonl` satır sayısı 0.
  - Geçerli token ile 204 ve dosyada `sha256` alanı olan 1 satır.
  - `GET /api/state` panel token'ı olmadan 401, token ile `{stealth:true,count:1}`.
  - `POST /api/toggle` `{stealth:false}` sonrası `GET /api/state` → `stealth:false`.
  - Store, `authorization` alanını `[REDACTED]` yaparak yazar.
- [ ] **Step 2:** `node --test tests/server.test.mjs` → FAIL (`Cannot find module ../server/index.js`).
- [ ] **Step 3:** `server/index.js` içinde `startServer` fonksiyonunu uygula: `node:http` router, `fs.appendFileSync`, `crypto.createHash('sha256')`, SSE abonelik Set'i, `redact()` yardımcısı.
- [ ] **Step 4:** `node --test tests/server.test.mjs` → 5/5 PASS.
- [ ] **Step 5:** Commit (repo yoksa bu adımı atla; dosyalar yerinde kalır).

---

### Task 3: Yönetim paneli

**Files:**
- Create: `/home/x/tuvis-osint-lab/server/public/index.html`
- Create: `/home/x/tuvis-osint-lab/server/public/app.js`
- Create: `/home/x/tuvis-osint-lab/server/public/style.css`
- Modify: `server/index.js` (statik servis + `/api/*` route'ları Task 2'de tanımlı)

**Interfaces:**
- Consumes: `GET /api/state`, `POST /api/toggle`, `POST /api/clear`, `GET /api/export`, `GET /events` (Task 2).
- Produces: panel token'ı `sessionStorage` içinde tutan, SSE ile canlı güncellenen UI.

- [ ] **Step 1: Write failing test** — `tests/panel.test.mjs`: `startServer` sonrası `GET /admin` → 200 ve HTML içinde `id="stealth-toggle"` ve `id="capture-table"` dizgeleri var; `GET /admin/app.js` → 200.
- [ ] **Step 2:** `node --test tests/panel.test.mjs` → FAIL (statik route yok).
- [ ] **Step 3:** `index.html` + `style.css` + `app.js` yaz: giriş kutusu (panel token), durum kartları, stealth toggle, sohbet allowlist input'u, tablo (zaman/chat/yön/metin — metin 120 karaktere kırpılır), temizle/export butonları, `EventSource('/events')` ile canlı ekleme.
- [ ] **Step 4:** `server/index.js` içinde `/admin` ve `/admin/*` statik servisi ekle (MIME: html/js/css).
- [ ] **Step 5:** `node --test tests/panel.test.mjs` → PASS. Ayrıca `curl -s http://127.0.0.1:8787/admin | grep stealth-toggle` → bulundu.

---

### Task 4: Eklenti lab kopyası ve güvenlik yamaları

**Files:**
- Create: `/home/x/tuvis-osint-lab/extension/` (orijinalden kopya)
- Create: `/home/x/tuvis-osint-lab/extension/js/stealth-content.js`
- Create: `/home/x/tuvis-osint-lab/extension/js/stealth-config.js`
- Modify: `/home/x/tuvis-osint-lab/extension/manifest.json`, `js/background.js`
- Create: `/home/x/tuvis-osint-lab/tools/set_storage.mjs`

**Interfaces:**
- Produces: `window.__LAB_CONFIG__` global'i (`{relayUrl, token, enabled, jitterMs, allowlist}`).
- Produces: `manifest.json` content_scripts → `js/stealth-content.js`; WAR boş; ad `Lab Helper`.

- [ ] **Step 1:** Orijinal dizini `cp -a` ile `extension/` altına kopyala; `find extension -name '*.map' -delete` çalıştır. Doğrula: map sayısı 0.
- [ ] **Step 2:** `background.js` içindeki `chrome.runtime.onMessageExternal.addListener(...)` ifadesini içeren tek satırı kaldır (tam satır, virgül dahil). Doğrula: `grep -c onMessageExternal extension/js/background.js` → 0.
- [ ] **Step 3:** `stealth-config.js` yaz: `window.__LAB_CONFIG__ = {relayUrl:"http://127.0.0.1:8787", token:"<LAB_RELAY_TOKEN>", enabled:true, jitterMs:[200,1500], allowlist:[]};` — token setup.sh tarafından env'den yazılır.
- [ ] **Step 4:** `stealth-content.js` yaz: `MutationObserver` ile mesaj düğümlerinden `{id, ts, chat, from, direction, text}` çıkar; `IndexedDB` outbox'a yaz; `fetch(relayUrl+'/relay/events', {method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}, body:JSON.stringify(ev)})`; başarıda outbox'tan sil. **Hiçbir DOM yazımı, console çağrısı, bildirim yok.** `enabled:false` ise hiç çalışmaz.
- [ ] **Step 5:** `manifest.json` düzenle: `name`/`short_name` = `Lab Helper`, `content_scripts[0].js = ["js/stealth-config.js","js/stealth-content.js"]`, `web_accessible_resources = []`, `permissions` yalnızca `storage`, `host_permissions` yalnızca `http://127.0.0.1/*`. `all_frames` kaldır.
- [ ] **Step 6:** `tools/set_storage.mjs` yaz: CDP ile Chrome'un extension storage'ına `base_url = "http://127.0.0.1:8787"` yazar; doğrulama çıktısı `base_url set`.
- [ ] **Step 7:** Doğrula: `node -e "JSON.parse(require('fs').readFileSync('extension/manifest.json'))"` → hata yok; `grep -c 'console\.' extension/js/stealth-content.js` → 0.

---

### Task 5: Mock WhatsApp + uçtan uca smoke test

**Files:**
- Create: `/home/x/tuvis-osint-lab/tests/mock-whatsapp/index.html`
- Create: `/home/x/tuvis-osint-lab/tests/smoke.mjs`

**Interfaces:**
- Consumes: Task 2 endpoint'leri, Task 4 extension'ı.
- Produces: `node tests/smoke.mjs` → test sonucu.

- [ ] **Step 1:** Mock sayfa yaz: `data-testid="message"` düğümleri olan, `[role="list"]` içinde basit bir sohbet görünümü; buton ile yeni mesaj ekler (Playwright'tan `page.click`).
- [ ] **Step 2:** `tests/smoke.mjs` yaz: `startServer(...)`, Playwright `chromium.launch({args:['--disable-extensions-except=<extension>','--load-extension=<extension>']})`, mock sayfaya git, mesaj ekle, `GET /api/state` içinde o metnin göründüğünü doğrula (3 sn polling).
- [ ] **Step 3:** Çalıştır: `node tests/smoke.mjs` → FAIL (Playwright kurulu değilse `npx playwright install chromium` gerekir; test bunu net bildirir).
- [ ] **Step 4:** Gerekli kurulumu yap, tekrar çalıştır → PASS, `count >= 1`.
- [ ] **Step 5:** Stealth kapalı senaryosu: config `enabled:false` ile extension yükle, mesaj ekle, `count` değişmediğini doğrula.

---

### Task 6: Kurulum/temizlik betikleri ve localhost kılavuzu

**Files:**
- Create: `/home/x/tuvis-osint-lab/setup.sh`
- Create: `/home/x/tuvis-osint-lab/cleanup.sh`
- Modify: `/home/x/tuvis-osint-lab/README.md`

**Interfaces:**
- Consumes: Task 1–5 artefaktları.
- Produces: tek komutla kurulum ve tek komutla temizlik.

- [ ] **Step 1:** `setup.sh`: env'den `LAB_RELAY_TOKEN`/`LAB_PANEL_TOKEN` üret (yoksa rastgele), `stealth-config.js`'e yaz, sunucuyu arka planda başlat, `tools/set_storage.mjs` çağır, özet yazdır.
- [ ] **Step 2:** `cleanup.sh`: sunucuyu durdur, `server/data/capture.jsonl` sil, Chrome profilinden lab extension'ını kaldır, geçici token dosyalarını sil.
- [ ] **Step 3:** `README.md` tamamla: `bash setup.sh`, `chrome://extensions` → Load unpacked, `http://127.0.0.1:8787/admin`, `node --test tests/*.test.mjs`, `node tests/smoke.mjs`, `bash cleanup.sh` adımları + stealth doğrulama kontrol listesi (Network'te harici istek yok, DOM'da yeni eleman yok, console boş).
- [ ] **Step 4:** Son doğrulama: `bash setup.sh && curl -s http://127.0.0.1:8787/relay/health` → `{"ok":true}`; `node --test tests/*.test.mjs` → PASS; `bash cleanup.sh` → sunucu kapalı, veri dosyası yok.

---

## Execution Handoff

Plan kaydedildi: `/home/x/tuvis-osint-lab/docs/superpowers/plans/2026-12-17-osint-relay-lab.md`.
Görevler birbirine sıkı bağlı (sunucu → panel → extension → smoke test), bu yüzden **Native** yürütme önerilir: tek oturumda sırayla uygula, en sonda tüm akışı birlikte doğrula.

Not: Playwright kurulumu gerekebilir; bu durumda `npx playwright install chromium` tek seferlik bir adımdır ve lab dışına veri göndermez.
