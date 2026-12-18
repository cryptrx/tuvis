# Tuvis CRM — Go + SQLite + daisyUI

WhatsApp görüşmelerini (relay'den gelen olaylar) müşteri yönetimine dönüştüren, tek başına çalışan
ve tüm ön yüzü ikiliye gömülü (embedded) bir Go uygulamasıdır. Arayüz **daisyUI 5 + daisyUI Charts
(ApexCharts)** kullanır; tüm varlıklar `web/vendor/` altında yerel kopyadır (CDN yoktur).

> Kapsam: bu dizin yalnızca kullanıcının kendi makinesinde (loopback) çalışan bir lab/CRM modülüdür.
> Mevcut Node relay (`server/`) ve eklenti (`extension/`) değiştirilmez; CRM onlardan bağımsız yeni
> bir modüldür. Birbirine `POST /api/ingest` veya doğrudan `curl` ile bağlanır.

## Özellikler

- **Kişiler / şirketler**: arama, etiket, sahip, kaynak, puan, notlar; kişi kartında WhatsApp/e-posta/Google/LinkedIn/Facebook/Harita/Meet hızlı aksiyonları.
- **Görüşmeler (Inbox)**: WhatsApp sohbet listesi, mesaj balonları, risk işaretleri, kişiye bağlama, okundu işaretleme.
- **Fırsatlar**: 7 aşamalı satış hattı (Yeni → İletişimde → Nitelikli → Teklif → Pazarlık → Kazanıldı/Kaybedildi), Kanban görünümü, aşama değiştirme, tutar/olasılık/kapanış tarihi.
- **Görevler / aktiviteler**: görev, arama, toplantı, not, e-posta; öncelik, termin, gecikmiş vurgusu, tamamlandı işaretleme.
- **Vakalar**: otomatik vaka numarası (`CASE-0001`), durum/öncelik.
- **Şablonlar**: dinamik mesaj şablonları (`{{name}}`, `{{company}}`, `{{phone}}`), panoya kopyalama.
- **Otomasyon**: tetikleyici → koşul → aksiyon kuralları (aşağıya bakın), kural test paneli ve çalışma kaydı.
- **DLP**: kart (Luhn), TCKN, IBAN (mod 97), e-posta, telefon, zararlı bağlantı (kısaltıcı, IP host, punycode, riskli TLD, userinfo, şüpheli host) ve anahtar kelime taraması; `monitor` / `quarantine` modu; alarm listesi.
- **Dashboard**: 8 KPI kartı + 6 daisyUI Charts grafiği (günlük mesaj hacmi çizgi, DLP risk alan, saatlik sütun, satış hattı donut, en aktif sohbetler yatay bar, risk dağılımı pie).
- **Ayarlar**: kurum/sahip/para birimi, webhook izinli hostlar, CSV/JSON dışa aktarım, tek tıkla demo veri.
- **Arayüz**: 31 daisyUI teması (tema seçici), koyu/açık, Ctrl+K global arama, mobil uyumlu drawer.

## Mimari

```
crm/
  cmd/crm/main.go            giriş noktası (bayraklar: -addr, -db, -token; env: CRM_ADDR, CRM_DB, CRM_TOKEN)
  internal/models/           JSON tipleri
  internal/dlp/              DLP motoru (server/lib/dlp.js'in Go portu) + testler
  internal/automation/       kural motoru (MatchEvent, aksiyonlar, webhook) + testler
  internal/store/            SQLite katmanı (modernc.org/sqlite, CGO'suz) — tüm CRUD, ingest, dashboard
  internal/api/              HTTP API + gömülü SPA servisi + seed + testler
  web/                       gömülü ön yüz (index.html, app.js, style.css, vendor/*)
  data/                      crm.db (çalışma verisi; git dışı)
```

### DLP (Go portu)

`ScanText(text, rules) models.Risk` — ham eşleşme **dönmez**, yalnızca `{level, score, findings:[{type, severity, count, reasons}]}`.
Ağırlıklar: credit_card 50, tckn 40, iban 30, keyword 35, phishing_url 50, phone 15, email 10.
Seviye: `score >= 60 → high`, `>= 30 → medium`, aksi `low`. `quarantine` modunda riskli mesajın içeriği saklanmaz, yerine `[DLP karantinası] …` yazılır.

### Otomasyon

Tetikleyiciler: `message_received`, `message_sent`, `risk_detected`, `contact_created`, `deal_stage_changed`.

Koşullar: `keywords` (herhangi biri), `allKeywords` (hepsi), `direction` (`in`/`out`), `minRisk`, `chatContains`, `contactTag`, `stage`, `newStage`.

Aksiyonlar: `add_tag`, `create_task` (subject, dueHours, priority, assignee), `create_case` (subject, priority), `move_deal_stage` (stage; açık fırsat yoksa yeni fırsat açar), `set_contact_owner`, `webhook` (yalnızca `127.0.0.1`/`localhost` veya ayarlardaki `webhookAllowlist`).

Her çalışma `automation_log` tablosuna yazılır ve kuralın `runCount` değeri artar.

## Çalıştırma

```bash
cd /home/x/tuvis-osint-lab/crm
go build -o bin/crm ./cmd/crm
CRM_TOKEN=benim-tokenim ./bin/crm -addr 127.0.0.1:8810 -db data/crm.db
# Token vermezseniz rastgele üretilir ve konsola yazılır.
```

Tarayıcı: <http://127.0.0.1:8810> → panel token'ı ile giriş.
İlk açılışta **Ayarlar → Demo veri ekle** ile örnek kişi, fırsat, mesaj, şablon ve otomasyon kuralları oluşturulur;
dashboard grafikleri ve otomasyon hemen dolu görünür.

### Testler

```bash
cd /home/x/tuvis-osint-lab/crm
go test ./...        # dlp, automation, api paketleri
```

### Relay'den olay aktarma

Node relay'deki yakalanan olaylar CRM'e iki yolla gelir:

1. Doğrudan `POST /api/ingest` (token: `X-CRM-Token` veya `Authorization: Bearer`):

```bash
curl -s -X POST http://127.0.0.1:8810/api/ingest \
  -H 'X-CRM-Token: benim-tokenim' -H 'content-type: application/json' \
  -d '{"id":"evt-1","ts":"2026-12-17T10:00:00Z","chat":"Ahmet Yılmaz","from":"Ahmet Yılmaz","direction":"in","text":"Fiyat teklifi alabilir miyim?"}'
```

2. Toplu: gövde `{"events":[...]}` veya JSON dizisi olabilir (en fazla 500 olay/istek).

Ingest akışı: DLP taraması → sohbet bul/aç → kişiyi telefon/sohbet adıyla eşle (yoksa `whatsapp` kaynaklı oluştur) → mesajı yaz (arka arkaya aynı `id` idempotent) → otomasyon tetikleyicilerini çalıştır.

### API özeti

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/api/health` | Sağlık (herkese açık) |
| GET | `/api/auth/check` | Token doğrulama |
| GET | `/api/meta` | Aşama/etiket/tetikleyici/aksiyon listeleri |
| GET | `/api/dashboard?days=7..90` | KPI + günlük/saatlik seriler + pipeline + risk |
| GET/POST | `/api/contacts` | Liste (`?q=&tag=`), oluştur |
| GET/PUT/DELETE | `/api/contacts/{id}` | Detay (fırsatlarla), güncelle, sil |
| GET | `/api/contacts/{id}/timeline` | Mesaj+aktivite+fırsat+vaka geçmişi |
| POST | `/api/contacts/{id}/tags` | Etiket ekle |
| GET/POST | `/api/companies` | Liste, oluştur |
| PUT/DELETE | `/api/companies/{id}` | Güncelle, sil |
| GET | `/api/conversations` | Sohbetler (`?q=`) |
| GET/PUT | `/api/conversations/{id}` | Mesajlar+kişi / kişi bağla (`{contactId}`) |
| POST | `/api/conversations/{id}/read` | Okundu yap |
| GET | `/api/messages?q=&chat=&direction=&risk=&flagged=1&limit=&offset=` | Filtreli mesajlar |
| GET/POST | `/api/deals` | Liste, oluştur |
| PUT/DELETE | `/api/deals/{id}` | Güncelle, sil |
| POST | `/api/deals/{id}/stage` | Aşama değiştir (`{stage}`) |
| GET/POST | `/api/activities` | Görevler (`?status=&contactId=`) |
| PUT/DELETE | `/api/activities/{id}` | Güncelle, sil |
| GET/POST | `/api/cases` | Vakalar (`?status=`) |
| PUT/DELETE | `/api/cases/{id}` | Güncelle, sil |
| GET/POST | `/api/templates` | Şablonlar |
| PUT/DELETE | `/api/templates/{id}` | Güncelle, sil |
| GET/POST | `/api/automation/rules` | Kurallar |
| PUT/DELETE | `/api/automation/rules/{id}` | Güncelle, sil |
| POST | `/api/automation/rules/{id}/test` | Kural testi (`{text, chat, direction}`) |
| GET | `/api/automation/log?limit=` | Çalışma kaydı |
| POST | `/api/ingest` | Olay al (tek/çoklu) |
| GET | `/api/dlp/alerts?limit=` | DLP alarmları |
| GET/PUT | `/api/settings` | CRM + DLP ayarları |
| GET | `/api/export?entity=contacts\|deals\|messages\|activities\|cases&format=csv\|json` | Dışa aktarım |
| POST | `/api/seed` | Demo veri |

Tüm `/api/*` (health hariç) istekleri `X-CRM-Token` veya `Authorization: Bearer <token>` ister.

## Gömülü arayüz varlıkları

- `web/vendor/daisyui.css` + `daisyui-themes.css` — daisyUI 5.0.49 (MIT)
- `web/vendor/apexcharts.min.js` + `apexcharts.css` — ApexCharts 4.5.0 (MIT)
- Lisans dosyaları `web/vendor/*-LICENSE` altındadır.

Grafikler daisyUI Charts yaklaşımıyla kullanılır: tooltip/eksen/grid renkleri `--color-base-*`,
`--color-primary` gibi daisyUI temalarından okunur; tema değiştirince grafikler yeniden çizilir.

## Güvenlik / sınırlar

- Varsayılan dinleme adresi `127.0.0.1:8810` (loopback).
- Token karşılaştırması sabit zamanlı (`subtle.ConstantTimeCompare`).
- Webhook'lar varsayılan olarak yalnızca loopback'e; harici host için ayarlardan allowlist gerekir.
- Tüm kullanıcı verisi arayüzde `textContent`/`createTextNode` ile yazılır (HTML enjeksiyonu yok).
- Lab/pentest kapsamı: kendi makinen ve kendi verilerin için; `docs/RULES_OF_ENGAGEMENT.md` geçerlidir.
