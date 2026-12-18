# 7 günlük geliştirme planı — Tuvis OSINT/Pentest Lab

Başlangıç: 2026-12-17. Kapsam: yalnızca bu depo (`/home/x/tuvis-osint-lab`) ve
kullanıcının kendi makinesi. Referans: `/media/mobbing2tb/Whatsapp/a.md/a.md`
(Tuvis'in kurumsal özellik listesi: arşivleme, DLP, zararlı bağlantı koruması,
CRM/güvenlik entegrasyonu). Bu lab bir **saldırı simülasyonu / pentest
artefaktıdır**; kapsam `docs/RULES_OF_ENGAGEMENT.md` ile sınırlıdır.

## Mevcut durum (başlangıç)

- Relay + tek ekranlık panel, 14 test, 1 SSE, 0 DLP, ayarlar bellekte (yeniden
  başlatınca sıfır), saklama yok, denetim izi yok, giriş alanlarında doğrulama
  yok, aynı olayın tekrarı çoğalıyor.
- Diğer ajan (OpenCode) panel arayüzünü sekmeli hale getiriyor: Genel bakış,
  Olaylar, DLP, Ayarlar, Denetim.

## Gün gün plan

### Gün 0 — Çekirdek v2 (Bug Fixer) — TAMAMLANDI
- [x] DLP motoru: TCKN, kart (Luhn), IBAN (mod 97), e-posta, telefon, zararlı
      bağlantı (kısaltıcı, IP host, punycode, riskli TLD, userinfo), anahtar
      kelime. Ham eşleşme saklanmaz/dönmez (`server/lib/dlp.js`).
- [x] `monitor` / `quarantine` modu, kural güncellemede mevcut kayıtların yeniden taranması.
- [x] Ayarların `settings.json` ile kalıcılığı (stealth, allowlist, DLP, saklama).
- [x] Saklama politikası: `retentionDays`, `maxEvents`, en eskileri düşürme,
      açılışta kompaktlama, saatlik temizliği.
- [x] Girdi doğrulama (alan tipleri/uzunlukları), aynı `id` tekrarında idempotent kabul.
- [x] Denetim izi `audit.jsonl` + `GET /api/audit`, sırsız kayıtlar maskeli.
- [x] Filtreli arama (`/api/events`), tek kayıt silme, filtreli dışa aktarım, SSE token doğrulaması, kalp atışı, istemci üst sınırı.
- [x] Sağlık ucu: sürüm, uptime, bellek (RSS/heap), olay sayısı.
- [x] Panel güvenlik başlıkları (CSP, nosniff, frame-ancestors none, no-store).
- [x] Regresyon: 32 test geçiyor (`node --test tests/*.test.mjs`).

### Gün 1 — Panel entegrasyonu ve sözleşme testleri
- [x] Panelin (OpenCode) tüm sekmeleri yeni API ile çalışıyor mu: Genel bakış,
      Olaylar (filtre/sayfa/sil), DLP (kural kaydet + alarm listesi), Ayarlar
      (stealth, allowlist, saklama), Denetim.
      Ölçüm (Playwright, geçici sunucu): giriş sonrası `count=3, flagged=2,
      health=v2.0.0`; 5 sekme görünür; 3 olay satırı; `q=TCKN` → 1 satır;
      2 DLP alarmı; 1 denetim kaydı; 0 konsol/sayfa hatası.
- [x] `tests/panel.test.mjs`: yeni sekmelerin kimlikleri ve `app.js` içindeki API
      çağrıları sözleşmeye uyuyor (OpenCode ekledi; 32 test yeşil).
- [x] `docs/ops/COORDINATION.md` güncel; OpenCode'a sahiplik + API sözleşmesi iletildi.
- Çıkış ölçütü: `node --test tests/*.test.mjs` yeşil, panelde her sekme hatasız açılıyor. — TAMAM

### Gün 2 — Kalıcı depolama ve ölçek
- [x] NDJSON dosya büyümesi ve bellek ölçüldü: 6–12 bin olaylık ani yükte tavan
      5000 çalışıyor, dosya ~1,5 MB sabit, canlı heap 11–12 MB, RSS 205–221 MB
      (boşta 65 MB). Ölçüm: `docs/ops/HARDWARE.md` "Ölçek probu".
- [ ~ ] RSS ilk tahminin (150 MB) üstünde: ayırıcı arena büyümesi; sızıntı yok.
      `node:sqlite` ikincil dizin şimdilik gereksiz (arama 8,5 ms), ertelendi.
- [ ] Yedekleme/geri yükleme adımı: `capture.jsonl` + `settings.json` + `audit.jsonl`
      kopyalama ve `cleanup.sh` ile uyum; RUNBOOK'a ekle.
- Çıkış ölçütü: 10 bin olayda arama < 100 ms (ölçüldü: 8,5 ms), RSS ≤ 300 MB, testler yeşil.

### Gün 3 — DLP v2 ve alarm iş akışı
- [ ] Kullanıcı tanımlı regex kuralları (ReDoS'a karşı uzunluk sınırı, `u` bayrağı, deneme süresi).
- [ ] Alarm onaylama/yanlış pozitif işaretleme; karantina kayıtlarını ayrı dosyada tutma seçeneği.
- [ ] DLP kural seti için hazır profiller (KVKK: TCKN/IBAN/telefon; PCI: kart; phishing).
- Çıkış ölçütü: yeni DLP testleri (en az 10 vaka) ve panelde alarm akışı çalışıyor.

### Gün 4 — Operasyon, dayanıklılık, kaynak sınırları
- [ ] Günlük rotasyon (`server.log`), pid/health doğrulama, zarif kapanış (SIGTERM).
- [ ] `NODE_OPTIONS=--max-old-space-size=256` ile çalıştırma; bellek artışı testi (24 saatlik hızlandırılmış simülasyon).
- [ ] OOM guardrail'leri `docs/ops/HARDWARE.md`'deki bütçeye işlendi; tek komutla sağlık özeti.
- Çıkış ölçütü: 1 saatlik yük testinde RSS sabit (±%10), 0 çökme.

### Gün 5 — Güvenlik incelemesi
- [ ] Security Reviewer ajanı: token karşılaştırmaları, CORS, path traversal, XSS,
      dosya izinleri, panoda sır sızması. Bulgular önem sırasıyla düzeltilir.
- [ ] `npm audit` yok (bağımlılık yok); `node --check` ve testler.
- Çıkış ölçütü: yüksek/orta önemde açık yok veya gerekçeli kabul kaydı var.

### Gün 6 — QA ve uçtan uca doğrulama
- [ ] `tests/smoke.mjs` yeni akışa göre: eklenti → relay → panel API → DLP → denetim.
- [ ] Panel için Playwright ile gerçek tarayıcı testi (giriş, sekme geçişi, filtre, DLP kaydet).
- [ ] README, RUNBOOK, RULES_OF_ENGAGEMENT tarih/saklama alanları dolduruldu.
- Çıkış ölçütü: smoke 2/2, E2E yeşil, dökümanlar güncel.

### Gün 7 — Kapanış
- [ ] Change Reviewer ile diff incelemesi; bulgular kapatıldı.
- [ ] Sürüm notu (`docs/ops/RELEASE-NOTES.md`), yedek, `cleanup.sh` provası.
- [ ] Kullanıcı onayı olmadan commit/push yok.
- Çıkış ölçütü: tüm testler yeşil, açık madde listesi sıfır veya gerekçeli.

## Riskler ve önlemler

| Risk | Etki | Önlem |
|---|---|---|
| Makinede RAM dar (13 GB boş, takas 7.9 GB dolu) | OOM, tarayıcı/ajan çökmesi | `HARDWARE.md` bütçesi: aynı anda 1 lab Chrome, en fazla 1 ek ajan, testler sıralı |
| Disk %94 dolu (7.6 GB boş) | Chromium indirme/ veri büyümesi başarısız | Veri `maxEvents` ile sınırlı; büyük indirme yok; düzenli `cleanup.sh` |
| İki ajan aynı dosyaya yazar | Kayıp iş | `COORDINATION.md` sahiplik tablosu, değişiklik öncesi `git status` |
| Eklenti gerçek hesapta yanlış çalışır | Kapsam ihlali | Yalnızca kullanıcının kendi profili/hesabı; `enabled:false` anahtarı |
| Sahte pozitif DLP gürültüsü | Alarm yorgunluğu | `monitor` varsayılan, anahtar kelime en az 2 karakter, kullanıcı onaylı quarantine |
