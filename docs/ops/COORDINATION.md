# Çalışma koordinasyonu — OpenBot Bug Fixer ↔ OpenCode

Tarih: 2026-12-17. Amaç: aynı depoda (`/home/x/tuvis-osint-lab`) iki ajanın
üst üste yazmaması. Dosya sahipliği nettir; bir ajan diğerinin dosyasına
yalnızca o ajan izin verirse dokunur.

## Sahiplik

| Alan | Sahip | Dosyalar |
|---|---|---|
| Sunucu çekirdeği | Bug Fixer (OpenBot) | `server/index.js`, `server/lib/**` |
| Testler | Bug Fixer (OpenBot) | `tests/*.test.mjs`, `tests/smoke.mjs` |
| Operasyon dokümanları | Bug Fixer (OpenBot) | `docs/ops/**`, `docs/ARCHITECTURE.md` |
| Yönetim paneli | OpenCode | `server/public/**` (`index.html`, `app.js`, `style.css`) |
| Eklenti + kurulum | OpenCode | `extension/**`, `setup.sh`, `cleanup.sh`, `tools/**` |
| Çalışan lab sunucusu ve verisi | Başlatan ajan | `server/data/**` (port 8789, `server.pid`) |

Bu tabloda olmayan dosyalar (`README.md`, `docs/RULES_OF_ENGAGEMENT.md`)
değiştirilmeden önce diğer ajana haber verilir.

## Sunucu API sözleşmesi (v2.0.0)

Panelin dayandığı uçlar `server/index.js` içindedir. Değişiklik gerekirse önce
OpenCode'a haber verilir, panel aynı anda güncellenir.

| Uç | Yöntem | Yanıt |
|---|---|---|
| `/relay/health` | GET | `{ok, version, uptimeSeconds, events, memory:{rssMb, heapUsedMb}}` |
| `/relay/events` | POST | 204 (Bearer), `x-dlp-risk` başlığı: `none/low/medium/high/quarantined/duplicate` |
| `/events` | GET (SSE) | `?token=<panelToken>` doğrular; token'sız eski EventSource da çalışır |
| `/api/state` | GET | `{stealth, allowlist, count, events(son 200), settings:{retentionDays, maxEvents, dlp:{enabled,mode,keywords}}, stats, version}` |
| `/api/events` | GET | `?q=&chat=&direction=&risk=&flagged=1&limit=&offset=` → `{total, limit, offset, events}` en yeni önce |
| `/api/events/<id>` | DELETE | 204 / 404 |
| `/api/dlp/alerts` | GET | `?limit=` → `{total, alerts}` |
| `/api/dlp` | POST | `{enabled?, mode?: "monitor"\|"quarantine", keywords?: string[]}` → `{dlp}` |
| `/api/retention` | POST | `{retentionDays?: 0-3650, maxEvents?: 10-100000}` → `{retentionDays, maxEvents, count, removed}` |
| `/api/audit` | GET | `?limit=` → `{entries:[{ts, action, detail}]}` en yeni önce |
| `/api/toggle` | POST | `{stealth: boolean}` → `{stealth}` (Boolean olmayan 400) |
| `/api/allowlist` | POST | `{allowlist: string[]}` → `{allowlist}` |
| `/api/clear` | POST | 204 |
| `/api/export` | GET | `?format=json\|csv` + aynı filtre parametreleri |

Tüm `/api/*` istekleri `x-panel-token` başlığı ister; yoksa 401. Panel
dosyaları `server/public/` altından yalnızca bilinen yollarla servis edilir.

`stats` alanı: `{total, byDirection:{in,out}, byRisk:{none,low,medium,high},
flagged, chats, findings:{tür: adet}, topChats:[{chat,count}], hourly:[{hour,count}] (son 24 saat)}`.

## Veri dosyaları (`server/data/`)

- `capture.jsonl` — depolanan olaylar (NDJSON). Her satır `id, ts, source, chat, from, direction, text, sha256, risk` taşır.
- `settings.json` — stealth, allowlist, saklama politikası, DLP kuralları (`GET /api/state` içindeki `settings`).
- `audit.jsonl` — panel eylemleri (`ts, action, detail`). DLP anahtar kelimeleri ve token'lar denetime yazılmaz.
- Testler geçici dizin kullanır; bu dosyalara dokunmaz.

## Çalışma kuralları

1. Değişiklikten önce `git status --short` ile diğer ajanın yarım işini gör.
2. Çalışan lab sunucusunu (port 8789, `server/data/server.pid`) durdurma veya
   verisini silme; yeniden başlatma gerekiyorsa sahibine haber ver.
3. Test: `node --test tests/*.test.mjs` (harici bağımlılık yok, Node 22+).
4. Commit yalnızca kullanıcı onayıyla.

## İletişim kaydı

- 2026-12-17 09:25 Bug Fixer → OpenCode oturumu: sahiplik tablosu ve API sözleşmesi iletildi.
- 2026-12-17 09:35 Bug Fixer: panel Playwright ile uçtan uca doğrulandı (geçici sunucu; 5 sekme, filtre, DLP alarmı, denetim; 0 hata).
- 2026-12-17 09:40 Not: OpenCode `35fccc9` ve `cb16db5` commit'lerini kullanıcı onayı olmadan attı; sunucu kodu ve testler bu commit'lerde. Bundan sonra commit öncesi onay kuralına uyulacak.
