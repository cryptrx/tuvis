# Tuvis — Şirket, Ürün ve Rakip Analizi

Tarih: 2026-12-18 · Kapsam: kurumsal mesajlaşma güvenliği / uyumluluk / arşivleme pazarı
Kaynaklar: tuvis.com (resmi), leapxpert.com, smarsh.com, globalrelay.com, thetalake.com, movius.ai, safegırardcyber.com, Microsoft Marketplace sertifikasyon kayıtları, basın duyuruları (kaynakça sonda).

> Not: Bu bir masaüstü araştırmasıdır. Her iddia için kaynak ve doğrulama düzeyi belirtilmiştir.
> "Doğrulandı" = resmi sitede/kaynakta doğrudan görüldü. "Rapor" = üçüncü taraf haberi.
> "Doğrulanamadı" = kamuya açık kaynakta teyit edilemedi.

---

## 1. Yönetici özeti

- **Tuvis**, kurumsal mesajlaşmayı (WhatsApp başta olmak üzere Telegram, iMessage, LINE, WeChat, SMS, sesli arama) **güvenlik + uyumluluk + üretkenlik** katmanlarıyla yöneten bir Enterprise SaaS platformudur. Merkez Tel Aviv; ilk adı **Whatslly**; 2022'de Tuvis olarak yeniden markalandı. [🔗 tuvis.com]
- Ürün üç sütuna ayrılır: **Security (VIS/DLP/URL/eylem kontrolü/SSO/BYOD)**, **Compliance (arşivleme, transkripsiyon, arama kaydı, denetim, eDiscovery ihracı)**, **Productivity (CRM senkronu, uygulama içi mini-CRM, AI özet/sınıflandırma, kampanya takibi)**.
- **En yakın doğrudan rakip: LeapXpert.** Haziran 2026'da **180 milyon USD** büyüme yatırımı aldı (Riverwood Capital); 2026 Gartner DCGA Magic Quadrant'te üst üste 3. yıl "Visionary". Kanal kapsamı bizden/Tuvis'ten geniş: WhatsApp, iMessage, WeChat, Signal, Telegram, LINE, SMS, RCS, Teams, Slack.
- **Arşivleme/uyumluluk tarafında Smarsh ve Global Relay** pazar lideri; **AI destekli gözetim/DLP tarafında Theta Lake** ciddi rakip; **operatör/numara tabanlı yakalamada Movius (MultiLine) ve TeleMessage (Smarsh Capture Mobile)** alternatif.
- **Pazar yönü:** "yasakla" değil "kontrol et" → DLP + arşiv + AI gözetim + SIEM entegrasyonu. Yeni rekabet alanı **AI ile konuşma istihbaratı** (satış fırsatı, memnuniyetsizlik, dolandırıcılık, çalışan davranışı).
- **Bizim proje (`crm/`) için boşluk:** çok-kanal adaptör katmanı, olay (incident) yönetimi + güvenlik panosu, ses/medya arşivi, SSO/RBAC, AI analiz. Mevcut güçlü yanlarımız: tek binary Go + SQLite (veri egemenliği), daisyUI panel, DLP motoru, otomasyon kuralları, yerel/loopback çalışma.

---

## 2. Şirket künyesi

| Alan | Bilgi | Düzey |
|---|---|---|
| Kuruluş | 2019 (Whatslly adıyla) | Rapor |
| İlk ad / yeni ad | Whatslly → Tuvis (2022) | Rapor / doğrulandı (site geçmişi) |
| Merkez | Tel Aviv, İsrail | Rapor |
| Yatırım | 2021'de ~11 milyon USD seed; Zeev Ventures ve Base Partners | Rapor (kamuya açık haber) |
| Kapsam | 60+ ülke, 100+ müşteri, 5 ülkede ekip | Rapor |
| Müşteri örnekleri | Telefónica, Petrobras, BTG Pactual, Liberty Seguros, XP, Pinterest, Subaru | Rapor (site referansları) |
| Sertifikalar | SOC 2 Type 2, ISO 27001 | Doğrulandı (tuvis.com/security) |
| Entegrasyon sayısı | "50'den fazla" | Doğrulandı (tuvis.com) |
| Fiyatlandırma | Kamuya açık liste yok; demo + kurumsal satış | Doğrulandı (site davranışı) |

**Doğrulanamayanlar:** kesin müşteri sayısı, ARR, çalışan sayısı, son tur değerlemesi, fiyat tarifesi.

---

## 3. Tuvis ürün ailesi

### 3.1 VIS — yapay zekâ ve iletişim istihbaratı
"Proactive surveillance" olarak tanımlanıyor: mesajları gerçek zamanlı analiz eder, olası politika/mevzuat ihlallerini bağlamla tespit eder, riskleri sınıflandırır, ekip ve sistemlere anlık alarm verir. Sesli mesajları metne çevirir (Azure AI Speech, Amazon Transcribe entegrasyonu). Otomatik kategori/özet ve CRM verisi doldurma (Azure OpenAI entegrasyonu). *(Doğrulandı: tuvis.com/security, /productivity)*

### 3.2 Security — kurumsal mesajlaşma güvenliği
- DLP: anahtar kelime + özel kural + politika motoru
- **URL politikaları**: zararlı/izinsiz bağlantıları mesajlaşma uygulaması içinde engelleme
- **Eylem kontrolü**: kopyala/yapıştır, ekran görüntüsü, dosya yükleme/indirme kontrolü
- **Filigran (watermark)** ile veri sızıntısını caydırma
- Güvenli tarayıcı, Zero-Trust/SSO, BYOD (MDM'li veya MDM'siz)
- Olay yönetimi + denetim; güvenlik panosu (toplam olay, DLP ihlali, günlük olay, ortalama çözüm süresi, en çok etkilenen kullanıcılar)
- **Check Point, Forcepoint, Netskope, Proofpoint, Sentinel, Splunk, QRadar, Cloudflare, CrowdStrike** gibi güvenlik sistemleriyle entegrasyon. *(Doğrulandı)*

### 3.3 Compliance — arşivleme ve mevzuat
- Mesaj, emoji, sticker, dosya, ses kayıtlarının tam arşivi; mobil + masaüstü
- **Ses transkripsiyonu** (Azure AI / Amazon Transcribe)
- **Arama kaydı**: telefonun yaptığı aramalar + API/kurumsal numara aramaları
- Denetim/soruşturma için kayıt yönetimi; "dönem ve kullanıcıya göre mesaj getirme"
- Kurumsal depolamaya aktarım: Azure Blob, S3, Google Cloud Storage, **Global Relay**, Microsoft Purview, SFTP
- Uyum çerçevesi: GDPR, LGPD, finans mevzuatı; SOC 2 / ISO 27001. *(Doğrulandı: tuvis.com/compliance)*

### 3.4 Productivity — CRM ve ekip verimliliği
- Mesajlaşmayı CRM'e senkron (Salesforce, Dynamics 365, HubSpot, Pipedrive, Creatio)
- **Uygulama içi mini-CRM**: sohbetten çıkmadan görev, aktivite, fırsat, kişi oluşturma; müşteri geçmişi kartı
- Arama kaydının CRM'e düşmesi; **konuşma özeti** ve otomatik etkinlik kaydı
- **Kampanya/anahtar kelime takibi**: etkileşen ajan sayısı, kampanya sayısı, erişim, gösterim
- Gerçek zamanlı raporlar, müşteri yolculuğu görünürlüğü. *(Doğrulandı)*

### 3.5 Microsoft Teams connector
Microsoft Marketplace'te "Tuvis Messaging Connector" yayında: WhatsApp görüşmelerini Teams üzerinden yürütme, her müşteri için ilişkili Teams grubu, iki yönlü mesaj/görsel/belge/ses aktarımı, WhatsApp Business şablonları, uyum için kayıt. SaaS olarak AWS'de çalışıyor; uygulama sertifikasyon sayfasında bu bileşen için AI özelliği belirtilmemiş. *(Rapor + Microsoft Marketplace kaydı)*

---

## 4. Kanal kapsamı

| Kanal | Tuvis (resmi listede) | Yakalama yöntemi (kamuya açık bilgi) |
|---|---|---|
| WhatsApp (kişisel/iş) | ✅ | Tarayıcı eklentisi / mobil cihaz / API |
| WhatsApp Business / Cloud API | ✅ | Resmi API |
| Telegram | ✅ | Masaüstü/mobil istemci + tarayıcı |
| iMessage | ✅ | macOS/mobil düzeyi (Apple kısıtları) |
| LINE | ✅ | Bölgesel (Asya) |
| WeChat | ✅ | Bölgesel (Çin) |
| Signal | ✅ (entegrasyon listesinde) | — |
| Slack / Teams | ✅ (entegrasyon) | Resmi API |
| SMS | ✅ | Operatör/numara (Movius, TeleMessage alternatifi) |
| Sesli arama | ✅ | Native + API aramaları, kayıt + transkript |
| E-posta / Outlook | ✅ (entegrasyon) | — |

> Önemli teknik ayrım: her kanal aynı yöntemle yakalanmıyor. Cihaz/uygulama güncellemeleri, OS kısıtları ve platform API politikaları ürünün çalışmasını doğrudan etkiler; kanal başına "mesaj/ek/ses/arama/silme" kapsamı ayrı doğrulanmalıdır.

---

## 5. Rakip haritası

### 5.1 Doğrudan rakipler

#### LeapXpert — en yakın ürün rakibi
- New York merkezli; "Governed Communication Intelligence" konumlandırması.
- Kanal: WhatsApp, iMessage, WeChat, Signal, Telegram, LINE, SMS, **RCS**, Teams, Slack; masaüstü + mobil; "Native Mode" (cihazdaki orijinal uygulama) ve "Governed Mode" (Teams/Slack/Leap Work üzerinden yönetilen mesajlaşma).
- Kayıt/uyum: timestamp + immutable arşiv, arşivleme/gözetim/eDiscovery sistemlerine ihracat.
- Yönetişim: politika uygulama, information barriers, gerçek zamanlı gözetim, DLP, mesajlaşma güvenliği.
- AI: **LeapXpert Intelligence** (Signals, Communication Workflows, Communication Agents, MCP ile Claude/Copilot entegrasyonu).
- Sertifika: SOC 2 Type 2, ISO 27001, FedRAMP Class C, GDPR, CCPA.
- **Haziran 2026: 180 milyon USD büyüme yatırımı** (Riverwood Capital liderliğinde). 2026 Gartner DCGA MQ'da 3. yıl "Visionary".
- **Neden önemli:** kanal genişliği, Teams/Slack içinde çalışabilme, FedRAMP ile kamu sektörü ve AI ajanları. *(Doğrulandı: leapxpert.com)*

#### Smarsh — arşivleme ve gözetim lideri
- Platform: Capture (Email, IM & Collaboration, Mobile, Social, Voice/Call Recording, Web), Archive, Surveillance, Discovery, Services.
- Mobil yakalama: SMS/MMS, WhatsApp, arama kayıtları; iOS + Android; BYOD/kişisel-kurumsal ayrımı; operatör/numara yakalama (**Capture Mobile, eski TeleMessage**) ve WhatsApp Business/Cloud yakalama.
- AI destekli gözetim (financial misconduct, non-financial misconduct), eDiscovery, kayıt yönetimi (FOIA), regülasyon odaklı (FINRA, SEC, FCA…).
- **Fark:** derin arşiv + soruşturma + kayıt yönetimi; CRM/üretkenlik tarafı sınırlı. Bizim için "uyumluluk katmanı" referansı. *(Doğrulandı: smarsh.com navigasyonu, TeleMessage/Smarsh dokümanları)*

#### Global Relay — finansal uyumluluk arşivi
- 100+ iletişim türü, değiştirilemez arşiv, eDiscovery, AI denetim; FINRA/SEC/FCA/MiFID II odaklı.
- **Aynı zamanda Tuvis'in entegrasyon ortağı** (Tuvis Arşiv hedefleri arasında Global Relay var) → her durumda ikame değil, ortak. *(Rapor + Tuvis channels sayfası)*

#### Theta Lake — AI destekli gözetim + DLP
- Mesaj, ses, video ve ekran paylaşımı analizi; risk tespiti, eDiscovery, legal hold, uyum denetimi; mevcut arşiv/ECM sistemleriyle entegrasyon.
- Kanal başına "entegrasyon ağırlıklı" (kendi başına yakalama değil, arşiv/iletişim platformlarına bağlanır).
- **Neden önemli:** Tuvis VIS'in yaptığı AI gözetim/DLP işini daha derin yapıyor; bizim "güvenlik panosu + AI" katmanımızın olgunluk referansı. *(Rapor + thetalake.com)*

### 5.2 Alternatif / tamamlayıcı rakipler

| Şirket | Odak | Neden alternatif |
|---|---|---|
| **Movius (MultiLine)** | Operatör numarası (ikinci iş numarası), sesli arama kaydı, SMS + **WhatsApp capture**, Teams entegrasyonu | Cihaz değiştirmeden numara tabanlı ayrım; T-Mobile gibi operatör ortaklıkları; CRM'den çok uyumluluk odaklı |
| **TeleMessage → Smarsh Capture Mobile** | SMS/MMS, sesli arama, WhatsApp yakalama; Android Archiver; Microsoft Purview konektörü | Operatör/cihaz tabanlı yakalama; Smarsh bünyesinde arşivle bütünleşik |
| **CellTrust (SL2)** | Güvenli mobil mesajlaşma, kurumsal SMS + WhatsApp, arşivleme | Numara/uygulama tabanlı kurumsal mesajlaşma; arşiv entegrasyonu |
| **SafeGuard Cyber** | Dijital kanal güvenliği, tehdit analizi, risk tespiti, uyum yönetimi | Kanal yakalama değil güvenlik analizi (SOC/SIEM odaklı) |
| **Jatheon / Intradyn** | SMS, iMessage, WhatsApp, WeChat metin arşivleme (KOBİ/orta ölçek) | Daha hafif, maliyet odaklı arşiv alternatifi |
| **Veritas / Proofpoint / Mimecast** | Kurumsal arşiv, e-posta güvenliği, gözetim | E-posta merkezli platformlar; mobil/mesaj kanallarını eklenti olarak kapsıyor |

### 5.3 Dolaylı rakipler (satın alma nedenini paylaşan)
- **Microsoft Purview** (Microsoft 365 içinde DLP + arşiv + Insider Risk) — "zaten lisansımız var" diyen kurumlar için güçlü alternatif.
- **Symphony / MindLink / Signal kurumsal** — yeni "uyumlu mesajlaşma" uygulaması ile kanalı değiştirme yaklaşımı.
- **Salesforce / Dynamics yerleşik mesajlaşma eklentileri** — CRM tarafında nokta çözümler.

---

## 6. Karşılaştırma matrisi

| Kriter | Tuvis | LeapXpert | Smarsh | Global Relay | Theta Lake | Movius | Bizim `crm/` |
|---|---|---|---|---|---|---|---|
| Kanal genişliği | 10+ | 10+ (RCS dahil) | Çok geniş (ses/sosyal/web dahil) | Çok geniş (100+ tür) | Entegrasyon | 3-4 (numara tabanlı) | 1 (WhatsApp) + plan |
| Yakalama yöntemi | Eklenti + mobil + API | Native/Governed, Teams/Slack | Cihaz + operatör + API | Arşiv/entegrasyon | Entegrasyon | Operatör/numara | Eklenti (tarayıcı) |
| Arşivleme | Güçlü | Güçlü | Çok güçlü | Çok güçlü | Entegrasyon | Entegrasyon | SQLite dosya |
| DLP | Güçlü (anahtar kelime + kural) | Güçlü | Güçlü | Güçlü | Çok güçlü | Ürüne bağlı | Güçlü (TR odaklı regex) |
| AI analizi | Var (VIS) | Var (Intelligence + ajanlar) | Var (Surveillance) | Var | Var (ses/video metin) | Doğrulanmalı | Yok |
| CRM | Güçlü (Salesforce/Dynamics/HubSpot) | Sınırlı-orta | Sınırlı | Sınırlı | Entegrasyon | Var (Teams) | Güçlü (kendi CRM'i) |
| Eylem kontrolü / filigran | Var | Var (DLP/politika) | Dolaylı | Dolaylı | Dolaylı | Yok | Yok |
| SSO / Zero-Trust | Var | Var | Var | Var | Var | Var | Yok (tek token) |
| Sertifikalar | SOC2, ISO27001 | SOC2, ISO27001, FedRAMP | SOC2, ISO27001 | SOC2, ISO27001 | SOC2, ISO27001 | SOC2, ISO27001 | — |
| Hedef pazar | Orta-büyük kurumsal, finans | Finans, kamu, Fortune 500 | Finans, kamu, orta ölçek | Finans | Finans, kurumsal | Finans, sağlık | Lab / KOBİ (şimdilik) |

*Matris, kamuya açık ürün sayfalarına dayalı niteliksel değerlendirmedir; puan/pazar payı değildir.*

---

## 7. Tuvis SWOT

**Güçlü yönler**
- WhatsApp + Salesforce çift odaklı, kurumsal satış için olgun referanslar (Petrobras, Telefónica, XP…)
- Security + Compliance + Productivity'yi tek platformda birleştirme
- Microsoft ekosistemiyle derin entegrasyon (Teams connector, Purview, Sentinel, Entra)
- SOC2 + ISO 27001; 50+ entegrasyon

**Zayıf yönler / riskler**
- Platform bağımlılığı: WhatsApp/Telegram/iMessage politika ve istemci değişiklikleri
- Şeffaf fiyatlandırma yok; self-service yok (demo satış)
- Ürün karmaşıklığı ve eklenti/cihaz yönetimi (kurulum sürtünmesi)
- Rakip LeapXpert'in 180M$ yatırımı ve FedRAMP avantajı

**Fırsatlar**
- AI ile konuşma istihbaratı (satış, memnuniyet, dolandırıcılık, çalışan davranışı)
- Veri egemenliği talebi (on-prem/yerel depolama; KVKK için Türkiye)
- Microsoft Purview/Sentinel ile beraber çalışan "tamamlayıcı" konum

**Tehditler**
- Microsoft Purview / Smarsh / Global Relay'in paket içine dahil edilmesi
- Regülasyon baskısının platformlara yapay kısıtlamalar getirmesi
- Ucuz mobil arşiv (Jatheon/Intradyn) oyuncularının fiyat baskısı

---

## 8. Pazar trendleri

1. **"Yasak değil, yönet"** — kurumlar WhatsApp'ı yasaklamak yerine kontrollü hâle getirmek istiyor.
2. **AI gözetim** — DLP'nin ötesine geçip anlam/bağlam analizi (intent, anomaly, risk score).
3. **Arşiv bütünlüğü** — immutable kayıt, hash zinciri, WORM, legal hold, denetim izi; eDiscovery/regülatör talepleri.
4. **Bağlantı politika motoru** — URL/ek/eylem (kopyala-yapıştır, ekran görüntüsü, dosya) kontrolü.
5. **BYOD + operatör numarası** — kişisel cihazlarda ayrı iş numarası (Movius/TeleMessage modeli).
6. **Microsoft/Google ekosistemi** — Purview/Sentinel/Teams içinden yönetim beklentisi.
7. **Yerel/veri egemenliği** — KVKK, sağlık/finans için ülke içi depolama.

---

## 9. Bizim proje (`crm/`) için çıkarımlar

**Öncelikli eklenmesi gerekenler (rakiplerle parite için):**

| # | Özellik | Neden |
|---|---|---|
| 1 | `channel` alanı + çok-kanal adaptörü (Telegram Bot API, Slack Events, Teams Graph, e-posta IMAP, SMS/Twilio) | Rakiplerin en büyük farkı kanal genişliği |
| 2 | Olay (incident) yönetimi + güvenlik panosu (açık/çözülen, günlük trend, MTTR, en riskli kullanıcı) | Tuvis/Theta Lake'in ana ekranı |
| 3 | RBAC + oturum + SSO (OIDC) ve on-prem çalışma | Kurumsal satın alma ön koşulu |
| 4 | Medya arşivi (ek/ses dosyası, hash, saklama) + ses transkripsiyonu (Whisper/yerel ASR) | Compliance ürününün çekirdeği |
| 5 | Değiştirilemez denetim izi (hash zinciri) + legal hold + SIEM ihracı (syslog/Splunk/Elastic) | Regülatör/denetim talebi |
| 6 | URL politikası + engelleme aksiyonu + otomasyon `create_incident` | Tuvis Security'nin ayırt edici özelliği |
| 7 | AI sağlayıcı arayüzü: özet, otomatik etiket/kategori, niyet, yanıt önerisi (yerel Ollama/OpenAI/Azure) | VIS/LeapXpert Intelligence karşılığı |
| 8 | Kampanya/anahtar kelime takibi (ajan, erişim, gösterim) | Tuvis Productivity'nin kampanya modülü |
| 9 | Salesforce/HubSpot/Dynamics connector iskeleti (webhook + alan eşleme) | CRM pazarına köprü |
| 10 | Eklenti tarafında eylem kontrolü (kopyala/ekran görüntüsü/dosya) ve filigran | Tuvis Security'nin eylem kontrolü |

**Konumlandırma fırsatı:** "Veri egemenliği + on-prem + Türkçe DLP/KVKK odaklı, açık API'li hafif kurumsal mesajlaşma denetim platformu". Büyük rakiplerin (Smarsh/Global Relay) ağır ve pahalı olduğu, LeapXpert'in FedRAMP/finans odaklı olduğu yerde; KOBİ/orta ölçek ve veri yerelde kalsın isteyen kurumlar için boşluk var.

---

## 10. Kaynakça

- Tuvis — ana sayfa, Channels, Security, Compliance, Productivity (tuvis.com; bot doğrulaması nedeniyle `r.jina.ai` üzerinden okundu)
- LeapXpert — ana sayfa, platform/governance, WhatsApp sayfası, 180M$ duyurusu (leapxpert.com; Haziran 2026)
- Smarsh — platform navigasyonu, Capture Mobile/TeleMessage dokümanları (smarsh.com, docs.smarsh.com)
- Global Relay — arşivleme/eDiscovery ürün sayfaları
- Theta Lake, Movius (MultiLine, T-Mobile ortaklığı), CellTrust (SL2), SafeGuard Cyber, Jatheon, Intradyn — resmi siteler
- Microsoft Learn — TeleMessage Android Archiver / Purview konektörü; Microsoft Marketplace — Tuvis Messaging Connector sertifikasyonu
- 2026 Gartner Magic Quadrant for Digital Communications Governance and Archiving (LeapXpert Visionary sonucu — şirket duyurusu)
