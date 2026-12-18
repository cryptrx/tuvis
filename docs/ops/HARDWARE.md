# Donanım, bellek ve OOM öngörüsü

Ölçüm: 2026-12-17 09:20 (bu makine, gerçek `ps`/`free`/`df` değerleri).
Hedef: proje çalışırken makinenin OOM (bellek tükenmesi) veya disk tükenmesi
yaşamaması.

## Anlık durum

| Kaynak | Toplam | Kullanılan | Boş / kullanılabilir | Not |
|---|---|---|---|---|
| RAM | 30.9 GB | 17.9 GB | 13.0 GB kullanılabilir | takas 15 GB, 7.9 GB'ı dolu |
| CPU | 12 çekirdek | — | — | — |
| Disk `/` | 115 GB | 102 GB | **7.6 GB (%94)** | en dar kaynak |
| `/tmp` (tmpfs) | 16 GB | 1.4 GB | 14 GB | RAM'den yer; büyük dosya koymayın |

### Belleği en çok yiyen süreçler (RSS toplamı)

| Süreç | RSS | Proje için gerekli mi |
|---|---|---|
| `node-MainThread` (76 süreç: MCP köprüleri, ajanlar) | 4.96 GB | çoğu değil |
| `npm` süreçleri (30) | 2.79 GB | geçici |
| `chrome` (26 süreç) | 2.75 GB | 1 lab profili evet |
| `opencode` (9 süreç) | 2.64 GB | 1 oturum evet |
| `paddleocr_mcp` (2) | 1.91 GB | bu proje için hayır |
| `python` (16) | 1.71 GB | çoğu değil |
| `openbot` (9) | 1.33 GB | uygulama |
| `omniroute` | 0.89 GB | altyapı |

## Proje bütçesi (önerilen üst sınırlar)

| Bileşen | Beklenen | Üst sınır | Sınır nasıl uygulanır |
|---|---|---|---|
| Relay sunucusu (`server/index.js`) | boşta 65 MB; 6–12 bin olaylık ani yükte RSS 205–221 MB, canlı heap 11–12 MB | **300 MB RSS** (heap 256 MB) | `maxEvents: 5000`, `stateEvents: 200`, `NODE_OPTIONS=--max-old-space-size=256` |
| Lab Chrome profili (1 pencere, 1–2 sekme) | 450–700 MB | 1 GB | tek profil, `--user-data-dir=/tmp/tuvis-lab-profile` |
| Panel sekmesi (aynı Chrome içinde) | 80–150 MB | 250 MB | ekstra tarayıcı açmayın |
| OpenCode / OpenBot ajan oturumu (1) | 250–550 MB | 700 MB | aynı anda en fazla 1 ek ajan |
| Playwright E2E (yalnız test sırasında) | 400–700 MB | 800 MB | testler sıralı, iş bitince kapanır |
| **Proje tepe toplamı** | **~1.7–2.3 GB** | **~3.0 GB** | 13 GB boş alanın %23'ü |

Karar: 13 GB kullanılabilir bellekle **1 relay + 1 Chrome + 1 ajan + sıralı
testler** güvenle çalışır. Aynı anda 2. Chrome profili + 2 ek ajan + Playwright
(~4.5 GB) açılırsa takas daha da dolar, Chrome sekmeleri "Aw, Snap" verir.
Gerekirse `paddleocr_mcp` gibi bu projeye hizmet etmeyen bir MCP sunucusu
kapatılarak ~1.9 GB boşaltılabilir (kullanıcı kararı).

### Ölçek probu (2026-12-17, geçici sunucu, `maxEvents: 5000`)

| Ölçüm | 6.000 olay | 12.000 olay |
|---|---|---|
| Gönderim hızı | ~4.500 olay/sn | ~4.700 olay/sn |
| Kalan kayıt | 5.000 (tavan çalışıyor) | 5.000 |
| `capture.jsonl` | ~1,48 MB | ~1,48 MB |
| RSS (GC sonrası) | 205 MB (boşta 65 MB) | 221 MB |
| Canlı heap | 12 MB | 11 MB |
| `GET /api/state` | 5,1 ms | ~5 ms |
| Arama (`/api/events?q=`) | 8,5 ms | 8,5 ms |
| Filtre (`chat+risk`) | 0,5 ms | 0,5 ms |

Yorum: bellek tavanla sınırlı; 6 binden 12 bine çıkınca RSS %8 artıp
durmakta (sızıntı değil, ayırıcı arena büyümesi). 5000 olaylık tavan ve
200 olaylık `state` yükü hedeflenen kullanımda rahat. Disk büyümesi doğrusal
değil, tavanla sabit (~1,5 MB).

## Disk bütçesi

| Kalem | Boyut |
|---|---|
| Depo (`.git` dahil) | ~13 MB |
| `capture.jsonl` (5000 olay × ~0.6–1 KB) | 3–5 MB |
| `audit.jsonl` (1000 kayıt) | ~0.2 MB |
| Lab Chrome profili (`/tmp`) | ~100–250 MB (RAM disk) |
| Playwright Chromium (zaten kurulu mu bakılmalı) | ~170–300 MB |

`/` üzerinde 7.6 GB boş: bu proje için yeterli, ama yeni büyük paket
kurulumu (npm paketleri, ikinci tarayıcı) yapılmaz. Proje **sıfır harici
bağımlılık** ilkesiyle çalışır; `npm install` gerekmez.

## OOM'a karşı işletim kuralları

1. Relay'i `NODE_OPTIONS=--max-old-space-size=256` ile çalıştırın; heap sızarsa
   süreç önce yavaşlar, bellek sınırında net hata verir (makineyi boğmaz).
2. `maxEvents` 5000'in üstüne çıkarılacaksa önce `free -m` ve RSS ölçün.
3. Testleri (`node --test`, Playwright) aynı anda iki kez koşmayın.
4. Uzun süren işlerde `free -m` ve `/relay/health` içindeki `memory.rssMb`
   değerini kontrol edin; RSS 150 MB üstüne çıkıp düşmüyorsa süreci yeniden başlatın.
5. Aynı anda ikiden fazla ajanı aynı makinede çalıştırmayın.
6. Büyük çıktıları `/tmp/opencode` yerine dosyaya yazıp kuyruklayın; `/tmp`
   tmpfs olduğundan RAM tüketir.

## Ölçüm komutları

```bash
free -m
ps -eo rss,comm --sort=-rss | awk 'NR>1 {a[$2]+=$1} END {for (k in a) printf "%6.0f MB  %s\n", a[k]/1024, k}' | sort -rn | head
df -h /
curl -s http://127.0.0.1:8789/relay/health
```
