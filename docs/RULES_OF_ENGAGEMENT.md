# Rules of Engagement — OSINT / Pentest Lab

Bu belge, Tuvis relay lab'ının yürütüleceği sınırları ve kuralları tanımlar.
Bu lab bir eğitim/pentest artefaktıdır; **bu bir saldırı simülasyonudur**.

## 1. Kapsam (Scope)

Lab **yalnızca** aşağıdaki kaynaklar üzerinde çalışır:

- Kullanıcının **kendi makinesi** (yerel geliştirme ortamı).
- Kullanıcının **kendi Chrome profili** (lab için ayrılmış profil).
- Kullanıcının **kendi WhatsApp Web hesabı**.

Relay sunucusu yalnızca `127.0.0.1` (loopback) üzerinde dinler; veri dışarıya çıkmaz.
Başka bir hesap, kullanıcı veya cihaz kapsam dışıdır.

## 2. Yasaklar (Out of Scope)

- Başka bir hesaba, kullanıcıya veya cihaza kurulum yapmak **yasaktır**.
- Paketi/artefaktı dağıtmak, paylaşmak veya yayınlamak **yasaktır**.
- Başka bir kişinin WhatsApp hesabını, CRM'ini veya verisini hedeflemek **yasaktır**.
- Artefaktı gerçek dünya gözetim aracı olarak kullanmak **yasaktır**.

## 3. Tarih Aralığı

- Başlangıç tarihi: ____________
- Bitiş tarihi: ____________

## 4. Veri Saklama ve Temizlik

- Yakalanan veri yalnızca `server/data/capture.jsonl` altında, yerel olarak saklanır.
- Veri saklama süresi: ____________ (yönetim panelinden ayarlanır).
- Test bitiminde `cleanup.sh` çalıştırılır: eklenti kaldırılır, Chrome profilindeki
  storage/ayar değişiklikleri geri alınır ve yakalanan veri silinir.
- Dışa aktarılan JSON/CSV dosyaları da temizlik kapsamındadır.

## 5. Onay

Bu kapsam dahilinde yürütülen tüm faaliyetler kullanıcının kendi hesabı, profili ve
makinesiyle sınırlıdır; simülasyon dışında hiçbir hedefe müdahale edilmez.
