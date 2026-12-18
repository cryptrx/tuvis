# Proje ekibi, hiyerarşi ve ajan yapılandırması

Bu proje tek makinede, sınırlı RAM ile yürür. Ekip küçük ve sıralıdır:
her ajanın tek işi, net dosya sınırı ve net çıktısı vardır. Aynı anda
en fazla iki yazıcı ajan çalışır (bkz. `HARDWARE.md`).

## Hiyerarşi

```
Kullanıcı (onay, kapsam, yayın kararı)
│
├── Proje Lideri / Çekirdek Geliştirici — Bug Fixer (OpenBot)   [bu ajan]
│     sunucu çekirdeği, DLP, saklama, denetim, testler, dokümanlar, backlog
│
├── Panel Geliştirici — OpenCode (CLI oturumu)
│     server/public/** (sekmeli panel), extension/**, setup.sh, cleanup.sh
│
└── İnceleme / Doğrulama (salt-okur, sırayla çağrılır)
      ├── Security Reviewer — güvenlik bulguları (Gün 5)
      ├── QA Tester — canlı kabul kontrolü (Gün 6)
      └── Change Reviewer — diff incelemesi (Gün 7)
```

## Ajan kartları

### 1. Bug Fixer — Proje Lideri (aktif, OpenBot)
- **İş:** Hatanın kök nedenini kanıtla, en küçük düzeltmeyi yap, orijinal
  hatada doğrula. Bu projede ayrıca sunucu çekirdeği ve operasyon dokümanları.
- **Yazabildiği dosyalar:** `server/index.js`, `server/lib/**`, `tests/**`,
  `docs/ops/**`, `docs/ARCHITECTURE.md`.
- **Yapmadığı:** Panel/eklentiyi değiştirmez, çalışan sunucuyu durdurmaz,
  commit atmaz.
- **Çıktı:** Kök neden, dosya:satır, düzeltme, komut + çıktı, açık kalanlar.
- **Bitiş ölçütü:** `node --test tests/*.test.mjs` yeşil; her değişiklik testli.

### 2. OpenCode — Panel Geliştirici (aktif, kullanıcının CLI ajanı)
- **İş:** Yönetim paneli sekmeleri (Genel bakış, Olaylar, DLP, Ayarlar,
  Denetim), eklenti ve kurulum betikleri.
- **Yazabildiği dosyalar:** `server/public/**`, `extension/**`, `setup.sh`,
  `cleanup.sh`, `tools/**`.
- **Sözleşme:** `docs/ops/COORDINATION.md` içindeki API. Değişiklik isterse
  Bug Fixer'a iletir.
- **Çıktı:** Çalışan panel + `node --test tests/*.test.mjs` yeşil.

### 3. Security Reviewer — güvenlik incelemesi (Gün 5, OpenBot)
- **İş:** Önem sırasına göre güvenlik riskleri, kod kanıtı ve en küçük düzeltme.
- **Devreye alma:** Kullanıcı onayı ve `openbot.send_message` ile
  `agent-b7cfaf7f-ca33-4deb-a575-75a804a3fb26` (Security Reviewer) hedeflenir.
- **Kapsam sınırı:** Salt-okur; düzeltmeleri Bug Fixer yazar.

### 4. QA Tester — kabul kontrolü (Gün 6, OpenBot)
- **İş:** Canlı panelde kabul listesini geç/kal olarak ölçer, ekran görüntüsü ve adımlarla.
- **Devreye alma:** `agent-8b7d5e20-051d-467d-ab27-1960c9bc8b3d`.
- **Kapsam sınırı:** Yalnız `127.0.0.1:8789` ve geçici test portu; veri silmez.

### 5. Change Reviewer — diff incelemesi (Gün 7, OpenBot)
- **İş:** Değişiklikteki tetikleyici + sonuç + en küçük düzeltme üçlüsüyle hata arar.
- **Devreye alma:** `agent-1acbbe07-d669-4b0d-a5a8-1e65424e8c87`.
- **Kapsam sınırı:** Salt-okur; commit atmaz.

## Çalışma protokolü

1. **Sahiplik önce gelir.** Değişiklik öncesi `git status --short` ve
   `COORDINATION.md` okunur; başka ajanın dosyasına dokunulmaz.
2. **İletişim:** Ajanlar arası mesaj `openbot.send_message` (OpenBot) veya
   OpenCode oturumunun prompt kuyruğu ile; kararlar `COORDINATION.md`
   "İletişim kaydı" bölümüne bir satır olarak yazılır.
3. **Kanıt zorunlu:** Her teslim komut + çıktı içerir; "çalışıyor" demek yetmez.
4. **Sıralı ağır iş:** Playwright/tarayıcı testleri aynı anda bir tane.
5. **Kullanıcı onayı olmadan:** commit, push, silme, dağıtım, dışarıya mesaj yok.

## Bu hafta kim ne yapıyor

| Gün | Bug Fixer | OpenCode | İnceleme ajanı |
|---|---|---|---|
| 0 | Çekirdek v2 + 32 test (bitti) | Panel sekmeleri (devam) | — |
| 1 | Sözleşme ve entegrasyon testleri | Panelin cila ve hata düzeltmeleri | — |
| 2 | Depolama ölçeği, 10 bin olay testi | Panelde gezinme/performans | — |
| 3 | DLP v2, alarm akışı | DLP sekmesi alarm onayı | — |
| 4 | Dayanıklılık, bellek/disk sınırları | Kurulum/cleanup betikleri | — |
| 5 | Güvenlik bulgularını düzeltme | Eklenti tarafı bulguları | Security Reviewer |
| 6 | Smoke + doküman | Panel E2E düzeltmeleri | QA Tester |
| 7 | Son düzeltmeler, sürüm notu | Son panel düzeltmeleri | Change Reviewer |
