# OSINT / Pentest Lab — Tuvis relay

## Amaç

Kullanıcının kendi WhatsApp Web hesabı ve kendi Chrome profili üzerinde gizli
(stealth) veri toplamanın tespit edilip edilemeyeceğini test etmek için kurulan
yerel bir OSINT/pentest laboratuvarı. **Bu bir saldırı simülasyonudur** ve yalnızca
kullanıcının kendi makinesinde çalışır; dağıtılmaz, başka hesap veya cihazlara
kurulmaz. Kapsam ve yasaklar için
[`docs/RULES_OF_ENGAGEMENT.md`](docs/RULES_OF_ENGAGEMENT.md) dosyasına bakın.

Kurulum, çalıştırma ve test komutları Task 6'da bu dosyaya eklenecektir.

## Dizin Listesi

- `README.md` — Bu dosya (iskelet; komutlar Task 6'da eklenecek).
- `docs/RULES_OF_ENGAGEMENT.md` — Kapsam, yasaklar, tarih ve temizlik kuralları.
- `extension/` — Tuvis eklentisinin lab kopyası (güvenlik yamaları uygulanmış; Task 2).
- `server/` — Yerel relay + yönetim paneli (`127.0.0.1:8787`; Task 3).
- `server/data/` — Yakalanan verinin saklandığı dizin (`capture.jsonl`).
- `tests/` — Yerel mock WhatsApp sayfası ve smoke testleri (Task 4).
- `tools/` — CDP storage yardımcı betikleri (Task 5).
- `setup.sh`, `cleanup.sh` — Kurulum ve temizlik betikleri (Task 5).
