# Global Plan (Track B — World Market SaaS)

Tarih: 2026-12-18 · Durum: **planlandı, Track A bittikten sonra başlanır**
İlgili: `TR-PLAN.md`, `UNIFIED-ARCHITECTURE.md`, `docs/research/tuvis-rakip-analizi.md` §9

Ürün Türkiye pazarına özel değildir; KVKK bir kısıt değildir. Bu hat, aynı kod tabanını
`profile=global` ile açarak **İngilizce-öncelikli, çok kiracılı, çok bölgeli kurumsal SaaS**
hedefini uygular. Birincil düzenleyici çerçeve: FINRA/SEC (ABD), FCA/MiFID II (UK/AB);
ikincil: GDPR/UK GDPR, CCPA/CPRA, LGPD, PIPEDA; AI: EU AI Act, ISO/IEC 42001.

## Hedef segment ve giriş
- Birincil: düzenlenmiş finans (bankalar, broker-dealer, servet yönetimi), ikincil: kamu, sağlık, ilaç, hukuk.
- Top-down satış: 30–60 gün pilot → kurumsal lisans. Self-service yok.
- Kanal: Microsoft Marketplace/Azure, Salesforce AppExchange, AWS Marketplace, Meta Business Partner/BSP, SIEM/arşiv ortakları.
- Fiyat: kullanıcı/ay + kanal + arşiv hacmi/saklama + AI modülü; yıllık sözleşme.

## G1 — Çok kiracılı çekirdek (multi-tenant)
- [ ] `tenant_id` tüm tablolarda; satır düzeyi izolasyon (repository katmanında zorunlu filtre)
- [ ] Kiracı başına yapılandırma/anahtar; kullanım ölçümü (kullanıcı, mesaj, GB)
- [ ] SQLite → Postgres geçişi (dev SQLite, prod Postgres; `store` arayüzü korunur)
- [ ] Kiracı onboarding API (`POST /api/admin/tenants`) + süper-yönetici konsolu
- [ ] Denetim logu tüm kiracı işlemleri için

## G2 — Kimlik, erişim, güvenlik yüzeyi
- [ ] SSO: OIDC + SAML, SCIM kullanıcı sağlama, MFA (TOTP), oturum çerezleri
- [ ] RBAC: `admin`, `auditor`, `supervisor`, `agent`, `super_admin`
- [ ] Kiracı başına API anahtarları + kapsam (scope)
- [ ] Şifreleme: aktarımda TLS, durağan veri AES-256, kiracı başına anahtar (BYOK/CMK)
- [ ] SOC 2 Type 2 kontrolleri (erişim gözden geçirme, değişiklik yönetimi, yedek/DR)

## G3 — Global çok kanallı yakalama
- [ ] Adaptör çerçevesi (`internal/channels`): `Send/Receive/Status/Capabilities`
- [ ] Öncelik: WhatsApp (kişisel + Business + Cloud API) → iMessage/SMS/RCS → Telegram/Signal →
      WeChat/LINE → Teams/Slack → sesli arama → e-posta
- [ ] Yakalama modları: tarayıcı eklentisi, mobil ajan (Android/iOS), native mode, governed mode (Teams/Slack), API/webhook
- [ ] Kanal yetenek matrisi (mesaj/ek/ses/arama/silme/düzenleme) ve kanal başına testler

## G4 — Global DLP + gözetim (supervision)
- [ ] Ülke kimlik doğrulayıcıları: US SSN/EIN, UK NINO, CPF/CNPJ, AB ulusal kimlik, pasaport
- [ ] Genel E.164 telefon, genel IBAN, kart (Luhn), e-posta, adres, kripto cüzdan adresi
- [ ] Sözlük (lexicon) + regex + (opsiyonel) ML; kural paketleri: `pci`, `pii-global`, `phishing`, `tr-kvkk`
- [ ] Gözetim iş akışı: lexicon listeleri, risk skoru, örnekleme, inceleme kuyruğu, karar kaydı
- [ ] Politika motoru: kanal/kullanıcı/grup/ek boyutu/şablon bazlı koşullar

## G5 — Uyumluluk arşivi ve eDiscovery
- [ ] WORM/değiştirilemez arşiv (S3 Object Lock veya eşdeğeri), hash zinciri, imza
- [ ] Saklama: 5–7 yıl, kanal/kiracı bazlı; legal hold; silme yasağı
- [ ] eDiscovery: arama, etiketleme, inceleme seti, **EDRM XML / PST / EML / CSV** ihracatı
- [ ] Connector'lar: S3, Azure Blob, Microsoft Purview, Global Relay, Smarsh, Splunk, Sentinel, Elastic, syslog/CEF
- [ ] Bölgesel veri yerleşimi (AB/ABD/UK/BR/APAC/TR) + on-prem/özel bulut paketi

## G6 — AI katmanı (model-agnostik)
- [ ] `internal/ai` sağlayıcıları: Azure OpenAI, AWS Bedrock, OpenAI, Google Gemini, yerel Ollama/vLLM
- [ ] Özellikler: özet, kategori/etiket, niyet, dolandırıcılık/memnuniyetsizlik sinyali, yanıt önerisi, ses transkripti
- [ ] PII redaksiyonu; müşteri verisiyle eğitim yok; insan onayı; karar gerekçesi (açıklanabilirlik)
- [ ] Model/prompt sürüm kaydı + denetim izi

## G7 — Güvenlik olayları ve gözetim panosu (global)
- [ ] Incident yönetimi (TR planındaki A2 altyapısı yeniden kullanılır) + SLA/escalation
- [ ] Yönetici panosu: olay trendi, MTTR, en riskli kullanıcı/sohbet, DLP ihlal türleri
- [ ] Eylem kontrolü (kopyala/yapıştır, ekran görüntüsü, dosya) + filigran
- [ ] URL politikası, tehdit istihbaratı beslemeleri (opsiyonel)

## G8 — Global ürün deneyimi
- [ ] Tam i18n: `en` varsayılan; `es`, `pt-BR`, `de`, `fr`, `ar` (RTL), `he` (RTL), `ja`, `zh`, `tr`
- [ ] Saat dilimi/para birimi/tarih biçimleri; çok dilli arama
- [ ] Açık API + webhook + geliştirici portalı + API dokümantasyonu (OpenAPI)
- [ ] Marketplace listeleri (Microsoft, AWS, Salesforce) + güvenlik değerlendirme paketi (SOC2 raporu, pen-test özeti, DPA, alt işleyici listesi)

## G9 — Sertifikasyon ve ölçek
- [ ] SOC 2 Type 2 → ISO 27001 → HIPAA (sağlık) → **FedRAMP** (kamu, sonraki aşama)
- [ ] Yük testleri (10k+ eşzamanlı kullanıcı, kuyruk/gecikme), gözlemlenebilirlik (metrik, iz, log)
- [ ] Çok bölgeli dağıtım, felaket kurtarma, RPO/RTO hedefleri

## İlk 12 ay odak sırası
1. G1 (multi-tenant) + G2 (SSO/RBAC) — satın alma ön koşulu
2. G3 (çok kanal: WhatsApp + Teams/Slack + iMessage/SMS) 
3. G5 (WORM arşiv + eDiscovery) + G4 (global DLP + supervision)
4. G6 (AI) + G7 (güvenlik panosu)
5. SOC 2 → ISO 27001 → FedRAMP

## Çıkış ölçütü
İki kiracı izole çalışıyor; SSO ile giriş; en az 4 kanal; WORM arşiv + eDiscovery ihracı;
global DLP kural paketleri; i18n (en + 4 dil); SOC 2 readiness raporu.
