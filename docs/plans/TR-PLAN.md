# Türkiye Ayağı Planı (Track A — Lab + TR Pilot)

Tarih: 2026-12-18 · Durum: **devam ediyor** · Sahiplik: `crm/**`, `server/public/**`, `extension/**`
İlgili: `GLOBAL-PLAN.md` (Track B), `UNIFIED-ARCHITECTURE.md` (tek çatı / profil mimarisi)

Bu plan, ürünün **Türkiye / KVKK odaklı, Türkçe-öncelikli** hattıdır. Amaç: tam çalışır,
test edilmiş, yönetilebilir bir iletişim denetimi + CRM + DLP + otomasyon ürünü ortaya
çıkarmak. Global plan (Track B) aynı kod tabanı üzerinde `profile=global` ile açılır.

## Tamamlananlar

- [x] Node relay + MV3 eklenti (stealth lab) + panel (Genel bakış, Olaylar, DLP, Ayarlar, Denetim)
- [x] Go CRM (`crm/`): SQLite, kişi/şirket/sohbet/fırsat/görev/vaka/şablon, otomasyon motoru
- [x] Türkçe DLP kuralları: kart (Luhn), TCKN, IBAN (mod 97), TR cep telefonu, e-posta, phishing URL, anahtar kelime
- [x] daisyUI 5 panel + daisyUI Charts (6 grafik), 31 tema, demo seed, CSV/JSON export
- [x] Kalıcı token (`data/.token`, 0600), `run.sh` / `stop.sh`, giriş hataları net mesaj
- [x] Testler: Go unit + ingest + API (28 test), Node relay 32 test, Playwright E2E
- [x] CI: GitHub Actions (Go CRM + Node relay), `crm/scripts/ci.sh` yerel CI

## Sıradaki işler (Türkiye ayağını kapatma)

### A1 — Çok kanal çekirdeği (Türkiye'de önce WhatsApp + Telegram ulaşılabilir kanal) — TAMAMLANDI
- [x] Veri modeline `channel` alanı (`messages`, `conversations`, `IngestEvent`) + migration (eski şema rebuild testi dahil)
- [x] Sohbet tekillik anahtarı `(channel, chat)`; ingest normalize + varsayılan `whatsapp`
- [x] `GET /api/channels` — kanal başına sohbet/mesaj/riskli/olay sayısı
- [x] Panel: **Kanal Merkezi** sekmesi + Inbox/Olaylar'da kanal filtresi
- [x] Dashboard: kanal dağılımı (donut) + olay trendi grafiği
- [x] Telegram Bot API webhook alıcısı (`POST /api/channels/telegram/webhook`, opsiyonel `TELEGRAM_WEBHOOK_SECRET`)

### A2 — Olay (Incident) yönetimi + güvenlik panosu — TAMAMLANDI
- [x] `incidents` tablosu (kind, severity, status: open/investigating/resolved, assignee, message_id/contact_id/chat/channel, resolution)
- [x] Otomatik olay üretimi: DLP risk eşiği (`autoIncidentRisk`), engelli URL, otomasyon `create_incident` aksiyonu
- [x] `GET/POST/PUT/DELETE /api/incidents`; durum çözülünce `resolved_at`
- [x] **Güvenlik panosu**: açık/inceleniyor/çözülen, günlük olay trendi, MTTR, en çok olay üreten sohbetler
- [x] Panel: **Olaylar** sekmesi (liste, filtre, durum değiştirme, detay, manuel olay, silme)

### A3 — URL politikası ve eylem kontrolü (kısmen tamam)
- [x] Ayarlarda `urlPolicy`: `enabled`, `allowlist`, `blocklist`, `action: flag|quarantine`
- [x] Ingest sırasında URL host kontrolü; ihlalde karantina + olay
- [x] Panel: Ayarlar altında URL politikası düzenleme
- [ ] Eklenti: kopyala/ekran görüntüsü/dosya olaylarını DLP'ye besleme (opsiyonel bayrak)

### A4 — Medya arşivi, ses transkripsiyonu, arama kaydı
- [ ] `attachments` tablosu + yerel blob deposu (SHA-256, boyut, MIME)
- [ ] `calls` tablosu (yön, süre, kayıt yolu, kişi/sohbet)
- [ ] Takılabilir ASR arayüzü (`internal/speech`): Whisper CLI (yerel) — transkript mesaja eklenir
- [ ] Panel: mesaj ekleri ve transkript görünümü

### A5 — Saklama, legal hold, arşiv ihracı
- [ ] Saklama günü + `legal hold` (kişi/sohbet bazlı dondurma); zamanlanmış imha + denetim izi
- [ ] Hash zincirli denetim izi (önceki hash alanı)
- [ ] Arşiv ihracı: yerel S3 uyumlu hedef + SFTP; syslog/CEF webhook

### A6 — AI katmanı (TR)
- [ ] `internal/ai` sağlayıcı arayüzü: `ollama` (yerel) / `openai` / `azure` / kapalı
- [ ] Özet, otomatik etiket, niyet; anahtar yoksa özellik kapalı
- [ ] Panel: konuşma özeti + "AI ile etiketle" butonu

### A7 — Operasyon ve kapanış
- [ ] Günlük log rotasyonu, zarif kapanış, health/pid doğrulama (Go tarafı)
- [ ] Yedekleme/geri yükleme (`crm/scripts/backup.sh`, `restore.sh`)
- [ ] Güvenlik incelemesi: token, CORS, path traversal, XSS, dosya izinleri
- [ ] Playwright E2E tüm sekmeler + smoke; sürüm notu

## Çıkış ölçütü
`go test ./...` ve `node --test tests/*.test.mjs` yeşil; E2E tüm sekmeler hatasız;
kanal + olay yönetimi + URL politikası uçtan uca çalışıyor; `crm/scripts/ci.sh` yeşil.
