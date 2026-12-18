# Tek Çatı — TR ve Global Profilleri Aynı Kod Tabanında

Tarih: 2026-12-18 · Kısa cevap: **Evet.** İki plan ayrı ürün değil; aynı çekirdeğin iki
konfigürasyonu. Ortak çekirdek bir kez yazılır; profil yalnızca "hangi modüller açık,
hangi kural paketleri yüklü, hangi dil/uyumluluk varsayılanları" sorusunu yanıtlar.

## Yaklaşım: tek binary, iki profil (`tr` | `global`)

```
APP_PROFILE=tr      → Türkiye / KVKK pilotu: Türkçe UI, tr-kvkk DLP paketi, tek-kiracı,
                      basit token girişi, SQLite, hızlı kurulum (mevcut durum)
APP_PROFILE=global  → Dünya pazarı SaaS: İngilizce UI + i18n, global DLP paketleri,
                      multi-tenant, SSO/RBAC, Postgres, WORM arşiv, eDiscovery, marketplace
```

Profil seçimi: ortam değişkeni (`APP_PROFILE`) veya kiracı ayarı (`compliance_profile`).
Öncelik: kiracı > ortam > varsayılan (`tr`).

## Katmanlar

| Katman | TR profili | Global profili | Paylaşılan? |
|---|---|---|---|
| Çekirdek veri modeli (kişi, sohbet, mesaj, fırsat, görev, vaka, otomasyon, olay) | ✅ | ✅ | **Ortak** |
| Ingest boru hattı (normalize → DLP → politika → olay → otomasyon) | ✅ | ✅ | **Ortak** |
| Kanal adaptör çerçevesi | WhatsApp + Telegram | + iMessage/SMS/RCS, WeChat/LINE, Teams/Slack, ses, e-posta | **Ortak çerçeve**, adaptörler profil bazlı açılır |
| DLP motoru (kart, IBAN, e-posta, telefon, URL, anahtar kelime) | ✅ | ✅ | **Ortak motor** |
| DLP kural paketleri | `tr-kvkk`: TCKN, TR cep telefonu, IBAN | `pii-global`, `pci`, `phishing`, `us-sec`, `uk-fca` (SSN/EIN, NINO, CPF/CNPJ, pasaport…) | Profil bazlı paket |
| Olay/incident motoru + güvenlik panosu | ✅ | ✅ (+ SLA/escalation) | **Ortak** |
| Otomasyon motoru | ✅ | ✅ | **Ortak** |
| Kimlik | tek token (`crm/data/.token`) | OIDC/SAML + SCIM + MFA + RBAC | Profil bazlı |
| Kiracılık | tek kiracı | çok kiracı (`tenant_id`) | Globalde açılır |
| Depolama | SQLite (tek dosya) | Postgres + S3/WORM | Arayüz ortak, sürücü profil bazlı |
| Arşiv | yerel dosya + CSV/JSON export | WORM + eDiscovery (EDRM/PST/EML) + SIEM connector | Globalde açılır |
| Arayüz dili | Türkçe | İngilizce varsayılan + i18n (es, pt-BR, de, fr, ar, he, ja, zh) | `web/i18n` sözlükleri |
| AI | Ollama (yerel) opsiyonel | Azure/Bedrock/OpenAI/Gemini + Ollama, PII redaksiyonu, AI Act kaydı | **Ortak arayüz** |

## Kod düzeni (hedef)

```
internal/profile/          profil tanımı: TR / Global; hangi modül + kural paketi + locale
internal/rules/            DLP kural paketleri (tr-kvkk, pci, pii-global, phishing…)
internal/channels/         adaptör çerçevesi + adaptörler
internal/incidents/        olay motoru (ortak)
internal/iam/              token (TR) | OIDC/SAML/SCIM/RBAC (global)
internal/archive/          dosya (TR) | WORM/S3 Object Lock + eDiscovery (global)
web/i18n/                  tr.json, en.json, … ; UI varsayılanı profile göre
```

Mevcut kodu kırmamak için geçiş kademeli:
1. **Şimdi (Track A):** `internal/profile` + `internal/rules` iskeleti; TR Davranışı aynen kalır
   (`profile=tr` varsayılan). Kanal + olay yönetimi + URL politikası eklenir (ikisi de ortak çekirdek).
2. **Track B başlarken:** `profile=global` ile multi-tenant/SSO/global DLP paketleri/i18n açılır.
3. Aynı test paketi iki profilde koşar; profil farkı yalnızca `profile_test.go` ve paket
   seçim testlerinde doğrulanır.

## Profil farkı örnekleri

| Konu | `tr` | `global` |
|---|---|---|
| Varsayılan dil | `tr` | `en` |
| Varsayılan DLP paketi | `tr-kvkk` + `pci` + `phishing` | `pii-global` + `pci` + `phishing` + `us-sec` + `uk-fca` |
| Kimlik doğrulama | `X-CRM-Token` / Bearer | OIDC/SAML oturumu + API scope |
| Kiracı | tek (`default`) | `tenant_id` zorunlu |
| DB | SQLite dosyası | Postgres |
| Arşiv | `data/archive/` | S3 Object Lock / WORM + eDiscovery |
| Eklenti | WhatsApp (web.whatsapp.com) | WhatsApp + Telegram/Slack/Teams web + mobil ajan |

## Karar
**İki plan tek çatıda, seçenekli kullanılır.** Track A (TR) önce bitirilir; Track B (Global)
aynı depoda `profile=global` ile açılır. Hiçbir modül çatallanmaz (fork yok); yalnızca
profil tarafından etkinleştirilir.
