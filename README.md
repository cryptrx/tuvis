# OSINT / Pentest Lab — Tuvis relay

## Amaç ve kapsam

Kullanıcının kendi WhatsApp Web hesabı ve kendi Chrome profili üzerinde gizli
(stealth) veri toplamanın tespit edilip edilemeyeceğini test etmek için kurulan
yerel bir OSINT/pentest laboratuvarıdır. **Bu bir saldırı simülasyonudur** ve
yalnızca kullanıcının kendi makinesinde, kendi hesabı ve kendi profiliyle
çalışır; dağıtılmaz, başka hesap veya cihazlara kurulmaz. Tüm trafik
`127.0.0.1` (loopback) üzerindedir; veri dışarıya çıkmaz.

Kapsam, yasaklar, tarih aralığı ve veri saklama/temizlik kuralları için
[`docs/RULES_OF_ENGAGEMENT.md`](docs/RULES_OF_ENGAGEMENT.md) dosyasını okuyun.

## Gereksinimler

- Linux + `bash` (betikler `set -euo pipefail` ile çalışır)
- Node.js 22+ (`fetch` ve global `WebSocket` gerekir; harici npm bağımlılığı yoktur)
- `curl`, `openssl` (veya `od`) — token üretimi ve sağlık kontrolü için
- Chrome/Chromium — eklentiyi `chrome://extensions` üzerinden yüklemek için
- Smoke testi için Playwright Chromium (tek seferlik, lab dışına veri göndermez):
  `npx playwright install chromium` (Playwright global kuruluysa yeterlidir)

## Hızlı başlangıç: `bash setup.sh`

Repo kökünde çalıştırın:

```bash
cd /home/x/tuvis-osint-lab
bash setup.sh
```

`setup.sh` sırayla şunları yapar:

1. `LAB_RELAY_TOKEN` ve `LAB_PANEL_TOKEN` ortam değişkenlerini okur; boşsa
   `openssl rand -hex 24` (yoksa `od /dev/urandom`) ile rastgele token üretir.
2. Gerçek token ve `relayUrl` değerini `extension/js/stealth-config.js`
   dosyasına yazar (`relayUrl: "http://127.0.0.1:<port>"`, `enabled: true`).
3. Relay sunucusunu arka planda başlatır:
   - günlük: `server/data/server.log`
   - pid: `server/data/server.pid`
4. `http://127.0.0.1:<port>/relay/health` yanıtı `{"ok":true}` olana kadar bekler.
5. Chrome'un CDP ucu (`CDP_URL`, varsayılan `http://127.0.0.1:9222`) erişilebilirse
   `tools/set_storage.mjs` ile eklenti storage'ına `base_url` yazar; erişilemiyorsa
   bunu atlar ve özet ekranında açıkça belirtir.
6. Panel adresini, token'ları ve sonraki adımları yazdırır.

Ortam değişkenleri:

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `LAB_PORT` | `8787` | Relay portu; `stealth-config.js` içindeki `relayUrl` de bu porta göre yazılır |
| `LAB_RELAY_TOKEN` | rastgele | Eklentinin `/relay/events` isteklerinde kullandığı Bearer token |
| `LAB_PANEL_TOKEN` | rastgele | `/admin` panelinin `x-panel-token` başlığı |
| `CDP_URL` | `http://127.0.0.1:9222` | Chrome uzak hata ayıklama uç noktası |

Örnek:

```bash
LAB_PORT=8788 LAB_RELAY_TOKEN=benim-relay-token LAB_PANEL_TOKEN=benim-panel-token bash setup.sh
```

> **Port 8787 doluysa:** `setup.sh` başka bir sürece dokunmaz, net bir hata verir
> ve `LAB_PORT=8788 bash setup.sh` önerir. Başka bir sürecin portunu zorla
> kapatmayın.

> **Token gizliliği:** `setup.sh`, `extension/js/stealth-config.js` içine gerçek
> relay token'ını yazar. Bu dosya git tarafından izlendiği için kurulumdan sonra
> commit atmadan önce `bash cleanup.sh` ile yer tutucuya geri döndürün.

## Eklentiyi yükleme (Load unpacked)

1. Chrome'da `chrome://extensions` adresini açın.
2. Sağ üstten **Developer mode**'u açın.
3. **Load unpacked** → `/home/x/tuvis-osint-lab/extension` dizinini seçin.
4. Listede **Lab Helper** görünmelidir. `setup.sh` çalıştıktan sonra yükleyin;
   böylece `stealth-config.js` gerçek token'ı içerir.
5. İsteğe bağlı (otomatik `base_url`): Chrome'u ayrı lab profili ve CDP portu ile
   başlatıp `tools/set_storage.mjs` çalıştırın:

```bash
google-chrome --user-data-dir=/tmp/tuvis-lab-profile --remote-debugging-port=9222
# eklenti yüklendikten sonra:
node tools/set_storage.mjs          # -> base_url set
```

`setup.sh` CDP ucunu açık bulursa bu adımı kendisi dener. Eklenti hedefi henüz
yoksa özet satırında "denendi ancak başarısız" görürsünüz; eklentiyi yükleyip
komutu elle tekrar çalıştırabilirsiniz.

## Yönetim paneli

- Panel: <http://127.0.0.1:8787/admin> (`LAB_PORT` kullandıysanız portu değiştirin)
- Girişte `setup.sh` çıktısındaki **panel token**'ını girin. Token yalnızca
  `sessionStorage` içinde tutulur.
- Panelden **stealth depolama kapısını** açıp kapatabilir, **sunucu tarafı
  depolama filtresi** olan sohbet allowlist'ini ayarlayabilir, canlı olayları
  (SSE `/events`) izleyebilir, kayıtları temizleyebilir veya JSON/CSV dışa
  aktarabilirsiniz.
- **Stealth kapısı davranışı:** Panelde stealth kapatıldığında (`stealth:false`)
  `/relay/events` isteği auth ve gövde doğrulamasından geçer ve `204` döner;
  ancak kayıt `events` listesine eklenmez, `capture.jsonl` dosyasına yazılmaz ve
  SSE istemcilerine yayınlanmaz. Eklenti tarafında yakalama yine outbox'a
  düşebilir; panel toggle'ı sunucu tarafı **depolama/dışa aktarma kapısıdır**.
  Eklentinin `stealth-config.js` içindeki `enabled:false` ise tam yakalama
  kapısıdır (içerik betiği hiç çalışmaz).
- **Allowlist davranışı:** Paneldeki allowlist sunucu tarafında depolamayı
  filtreler (`POST /api/allowlist`, `GET /api/state` içinde `allowlist`).
  Liste boş değilse yalnızca listedeki `chat` değerine sahip olaylar saklanır;
  diğerleri `204` ile yanıtlanır ama yazılmaz. Hem stealth hem allowlist
  koşulu aynı anda sağlanmalıdır.
- Sağlık kontrolü: `curl -s http://127.0.0.1:8787/relay/health` → `{"ok":true}`

## Test komutları

```bash
# Birim/entegrasyon testleri (server + panel): 12 test
node --test tests/*.test.mjs

# Uçtan uca smoke testi (gerçek relay + eklentinin geçici kopyası + mock WhatsApp): 2/2
node tests/smoke.mjs
```

Smoke testi Playwright Chromium'u `channel: 'chromium'` ile başlatır; Chromium
kurulu değilse önce `npx playwright install chromium` çalıştırın. Smoke testi
repo içindeki eklenti dosyalarını değiştirmez; geçici kopya kullanır ve işi
bitince siler.

## Stealth doğrulama kontrol listesi (manuel)

Eklentiyi kendi lab profilinizde yükledikten ve `https://web.whatsapp.com`
sayfasını açtıktan sonra DevTools (F12) ile kontrol edin:

- [ ] **Harici istekler engellenir:** `manifest.json` içinde `update_url`
      yoktur ve `host_permissions` yalnızca `http://127.0.0.1/*` ile sınırlıdır.
      Eklentide korunan derlenmiş `extension/js/background.js` çalışma anında
      harici adreslere (ör. `whatslly.com`, `jump.tuvis.com`) istek **denemeye**
      çalışabilir; ancak host izni loopback dışına çıkmadığı için tarayıcı bu
      istekleri engeller. Network sekmesinde başarılı (yanıt alan) dış alan
      isteği görünmemelidir; laboratuvarın kendi ürettiği istekler yalnızca
      `127.0.0.1:<port>/relay/events` (POST) olmalıdır.
- [ ] **DOM'da yeni eleman yok:** Elements sekmesinde sayfa yüklendikten sonra
      yeni bir `<script>`, `<iframe>`, görünür düğüm, `data-*` işaretçisi veya
      enjekte edilmiş stil eklenmemeli. Yalnızca sayfanın kendi yapısı kalmalı;
      `document.querySelectorAll('[data-lab], [data-tuvis], #tuvis-root')` boş
      dönmeli.
- [ ] **Console boş:** Console sekmesinde eklentiden kaynaklanan hata, uyarı
      veya log satırı olmamalı (özel `console.log`/`console.debug` yok).
- [ ] **İzinler dar:** `chrome://extensions` → Lab Helper → Details:
      izinler yalnızca `storage`; `host_permissions` yalnızca
      `http://127.0.0.1/*`; içerik betiği yalnızca
      `https://*.whatsapp.com/*` üzerinde çalışır (web + beta/alternatif subdomain).
      `web_accessible_resources` boş, `all_frames` yok.
- [ ] **Çalışma zamanı davranışı:** Stealth açıkken bir test mesajı relay'e
      düşer (`/api/state` sayacı artar) ve panelde görünür; panelden stealth
      kapatıldığında istekler `204` dönse de sunucu yeni kayıt saklamaz, dosyaya
      yazmaz ve yayınlamaz. Eklentideki outbox `chrome.storage.local` içindedir
      (sayfa origin'inden görünmez).
- [ ] **Jitter:** Kayıtların gönderim zamanları sabit aralıklı değil,
      `jitterMs: [200, 1500]` aralığında dağılmış olmalı.
- [ ] **Token zorunlu:** Token'sız `POST /relay/events` isteği `401` döner.

## Temizlik: `bash cleanup.sh`

```bash
cd /home/x/tuvis-osint-lab
bash cleanup.sh
```

`cleanup.sh`:

1. `server/data/server.pid` içindeki süreci (yalnızca bu lab sunucusu olduğu
   doğrulanırsa) durdurur; yabancı süreçlere dokunmaz.
2. `server/data/capture.jsonl`, `server/data/server.log` ve
   `server/data/server.pid` dosyalarını siler.
3. `extension/js/stealth-config.js` dosyasını yer tutucu token
   (`<LAB_RELAY_TOKEN>`) ve varsayılan `relayUrl` (`http://127.0.0.1:8787`) ile
   geri yükler.
4. Silinenleri ve kalan manuel adımları yazdırır. Idempotenttir: tekrar
   çalıştırmak hata vermez.

Betik yalnızca `/home/x/tuvis-osint-lab` altındaki dosyalara dokunur. Chrome
profilindeki eklentiyi kaldırmak ve indirilen JSON/CSV dışa aktarımlarını silmek
manueldir:

- `chrome://extensions` → **Lab Helper** → **Remove**
- Varsa indirilen `capture.json` / `capture.csv` dosyalarını silin
- Doğrulama: `curl -s http://127.0.0.1:8787/relay/health` bağlantı reddetmeli,
  `ls server/data/` yalnızca `.gitkeep` göstermeli.

## Sorun giderme

- **"portu başka bir süreç tarafından kullanılıyor"** — Port 8787 başka bir
  uygulamada olabilir (ör. `artex-bin`). O süreci öldürmeyin; `LAB_PORT=8788
  bash setup.sh` kullanın ve panel adresini buna göre açın.
- **Panelde 401** — `setup.sh` çıktısındaki güncel panel token'ını girdiğinizden
  emin olun; sunucu yeniden başlatıldıysa token değişmiş olabilir.
- **Eklenti relay'e kayıt göndermiyor** — `extension/js/stealth-config.js`
  içindeki token'ın çalışan sunucunun token'ıyla ve `relayUrl` portunun
  `LAB_PORT` ile eşleştiğini kontrol edin; panelde stealth'in açık olduğundan
  emin olun; eklentiyi `chrome://extensions` üzerinden yeniden yükleyin.
- **`set_storage.mjs` başarısız** — Chrome `--remote-debugging-port=9222` ile
  açık ve Lab Helper yüklü olmalı; `CDP_URL` ile uç noktayı değiştirebilirsiniz.
- **Smoke testi Chromium bulamıyor** — `npx playwright install chromium`.

## Dizin listesi

- `README.md` — Bu kılavuz.
- `docs/RULES_OF_ENGAGEMENT.md` — Kapsam, yasaklar, tarih ve temizlik kuralları.
- `extension/` — Tuvis eklentisinin lab kopyası (güvenlik yamaları uygulanmış).
- `server/` — Yerel relay + yönetim paneli (`127.0.0.1:8787`).
- `server/data/` — Çalışma zamanı verisi (`capture.jsonl`, `server.log`,
  `server.pid`; `.gitignore` kapsamında).
- `tests/` — Yerel mock WhatsApp sayfası, birim/panel testleri ve smoke testi.
- `tools/set_storage.mjs` — CDP üzerinden eklenti storage'ına `base_url` yazar.
- `setup.sh` — Tek komutla kurulum ve sunucu başlatma.
- `cleanup.sh` — Tek komutla sunucuyu durdurma, veriyi silme ve yapılandırmayı
  yer tutucuya döndürme.
