package api

import (
	"fmt"
	"net/http"
	"time"

	"tuvis/crm/internal/models"
)

// seed — demo veri seti (grafiklerin ve otomasyonun dolu görünmesi için).
func (a *API) seed(w http.ResponseWriter, r *http.Request) {
	var opts struct {
		Force bool `json:"force"`
	}
	readBody(w, r, &opts)
	existing, _ := a.Store.ListContacts("", "")
	if len(existing) > 0 && !opts.Force {
		writeJSON(w, 200, map[string]any{"seeded": false, "message": "data already exists"})
		return
	}
	// Şirketler
	companies := []models.Company{
		{Name: "Acme Yazılım A.Ş.", Domain: "acme.com.tr", Industry: "Teknoloji"},
		{Name: "Marmara Lojistik", Domain: "marmaralog.com", Industry: "Lojistik"},
		{Name: "Ege Tekstil", Domain: "egetekstil.com", Industry: "Üretim"},
		{Name: "Nova Finans", Domain: "novafinans.com", Industry: "Finans"},
	}
	compIDs := []int64{}
	for _, c := range companies {
		if created, err := a.Store.CreateCompany(c); err == nil {
			compIDs = append(compIDs, created.ID)
		}
	}
	// Kişiler
	contacts := []models.Contact{
		{Name: "Ahmet Yılmaz", Phone: "+90 532 111 22 33", Email: "ahmet@acme.com.tr", Title: "Satın Alma Müdürü", Tags: []string{"sıcak"}, Owner: "Selin", Source: "whatsapp"},
		{Name: "Ayşe Demir", Phone: "+90 555 222 33 44", Email: "ayse@marmaralog.com", Title: "Operasyon Direktörü", Tags: []string{"kurumsal"}, Owner: "Selin", Source: "whatsapp"},
		{Name: "Mehmet Kaya", Phone: "+90 505 333 44 55", Email: "mehmet@egetekstil.com", Title: "Genel Müdür", Tags: []string{"vip"}, Owner: "Emre", Source: "manual"},
		{Name: "Zeynep Çelik", Phone: "+90 544 444 55 66", Email: "zeynep@novafinans.com", Title: "Finans Analisti", Tags: []string{"soğuk"}, Owner: "Emre", Source: "whatsapp"},
		{Name: "Can Öztürk", Phone: "+90 546 555 66 77", Email: "can@acme.com.tr", Title: "IT Müdürü", Tags: []string{}, Owner: "Selin", Source: "whatsapp"},
	}
	contactIDs := []int64{}
	for i, c := range contacts {
		if i < len(compIDs) {
			cid := compIDs[i]
			c.CompanyID = &cid
		}
		if created, err := a.Store.CreateContact(c); err == nil {
			contactIDs = append(contactIDs, created.ID)
		}
	}
	// Fırsatlar
	stages := []string{"new", "contacted", "qualified", "proposal", "negotiation", "won", "lost"}
	titles := []string{"Yıllık lisans yenileme", "Lojistik entegrasyon", "WhatsApp arşivleme", "DLP paketi", "CRM kurulum", "Kurumsal eğitim", "Pilot proje"}
	amounts := []float64{120000, 85000, 64000, 45000, 230000, 18000, 32000}
	for i := range stages {
		var cid *int64
		var coid *int64
		if len(contactIDs) > 0 {
			v := contactIDs[i%len(contactIDs)]
			cid = &v
		}
		if len(compIDs) > 0 {
			v := compIDs[i%len(compIDs)]
			coid = &v
		}
		a.Store.CreateDeal(models.Deal{
			Title: titles[i], ContactID: cid, CompanyID: coid, Stage: stages[i],
			Amount: amounts[i], Currency: "TRY", Probability: 20 + i*12,
			CloseDate: time.Now().AddDate(0, 0, 7+i*5).Format("2006-01-02"),
		})
	}
	// Aktiviteler
	if len(contactIDs) > 0 {
		for i, subj := range []string{"Teklifi hazırla", "Demo toplantısı ayarla", "Sözleşmeyi incele", "Fiyat listesi gönder"} {
			cid := contactIDs[i%len(contactIDs)]
			a.Store.CreateActivity(models.Activity{
				Type: []string{"task", "meeting", "call", "email"}[i%4], Subject: subj, ContactID: &cid,
				DueAt:    time.Now().Add(time.Duration(i*24-12) * time.Hour).UTC().Format(time.RFC3339),
				Priority: []string{"high", "medium", "low", "medium"}[i%4], Status: "open", Assignee: "Selin",
			})
		}
		cid := contactIDs[0]
		a.Store.CreateActivity(models.Activity{Type: "task", Subject: "Karşılama çağrısı", ContactID: &cid, Status: "done", Priority: "low", Assignee: "Selim"})
	}
	// Vakalar
	if len(contactIDs) > 1 {
		c1 := contactIDs[1]
		c2 := contactIDs[2]
		a.Store.CreateCase(models.Case{Subject: "Mesajlar CRM'e geç düştü", Description: "Senkronizasyon gecikmesi kontrol edilecek.", ContactID: &c1, Status: "open", Priority: "high"})
		a.Store.CreateCase(models.Case{Subject: "Fatura bilgisi talebi", Description: "Muhasebe birimine iletildi.", ContactID: &c2, Status: "closed", Priority: "medium"})
	}
	// Şablonlar
	templates := []models.Template{
		{Name: "İlk karşılama", Category: "genel", Body: "Merhaba {{name}}, bize ulaştığınız için teşekkürler. Size nasıl yardımcı olabiliriz?"},
		{Name: "Fiyat teklifi", Category: "satış", Body: "Merhaba {{name}}, {{company}} için hazırladığımız teklif ekte. Sorularınız için buradayım."},
		{Name: "Toplantı hatırlatma", Category: "takvim", Body: "Merhaba {{name}}, yarınki görüşmemizi hatırlatmak isterim. Saat uygun mu?"},
		{Name: "Teşekkür", Category: "genel", Body: "{{name}}, görüşme için teşekkürler. Görüşmelerimizi CRM'de kaydettim."},
	}
	for _, t := range templates {
		a.Store.CreateTemplate(t)
	}
	// Otomasyon kuralları
	rules := []models.AutomationRule{
		{Name: "Fiyat sorusu → takip görevi", Enabled: true, Trigger: "message_received",
			Conditions: models.RuleCond{Keywords: []string{"fiyat", "ücret", "teklif"}},
			Actions:    []models.Action{{Type: "add_tag", Value: "fiyat-sordu"}, {Type: "create_task", Subject: "Fiyat teklifi hazırla", DueHours: 24, Priority: "high"}}},
		{Name: "DLP riski → vaka aç", Enabled: true, Trigger: "risk_detected",
			Conditions: models.RuleCond{MinRisk: "medium"},
			Actions:    []models.Action{{Type: "add_tag", Value: "dlp-inceleme"}, {Type: "create_case", Subject: "DLP risk incelemesi", Priority: "high"}}},
		{Name: "Toplantı isteği → aşama ilerlet", Enabled: true, Trigger: "message_received",
			Conditions: models.RuleCond{Keywords: []string{"toplantı", "görüşme", "demo"}},
			Actions:    []models.Action{{Type: "add_tag", Value: "toplanti-istedi"}, {Type: "move_deal_stage", Stage: "qualified", Subject: "Demo talebi"}}},
	}
	rules = append(rules, models.AutomationRule{
		Name: "Yüksek risk → olay + görev", Enabled: true, Trigger: "risk_detected",
		Conditions: models.RuleCond{MinRisk: "high"},
		Actions: []models.Action{
			{Type: "create_incident", Subject: "Yüksek risk incelemesi", Priority: "high"},
			{Type: "create_task", Subject: "Riskli mesajı incele", DueHours: 8, Priority: "high"},
		},
	})
	for _, r := range rules {
		a.Store.CreateRule(r)
	}
	// URL politikası örneği: kısaltıcı ve riskli TLD'leri işaretle.
	cur := a.Store.GetSettings()
	cur.URLPolicy = models.URLPolicy{Enabled: true, Action: "flag", Blocklist: []string{"bit.ly", "*.zip", "*.top"}}
	cur.AutoIncidentRisk = "medium"
	cur.Company = "Tuvis Lab CRM"
	a.Store.SaveSettings(cur)
	// Mesajlar: son 14 güne yayılmış örnek konuşmalar (DLP örnekleri dahil).
	chats := []struct {
		chat string
		msgs []string
	}{
		{"Ahmet Yılmaz", []string{
			"Merhaba, ürün hakkında bilgi alabilir miyim?",
			"Elbette, hangi konuda yardımcı olabilirim?",
			"Kurumsal paketin fiyatı nedir?",
			"Fiyat teklifini hazırlayıp gönderiyorum.",
			"Teşekkürler, toplantı ayarlayabilir miyiz?",
		}},
		{"Ayşe Demir", []string{
			"Merhaba, entegrasyon süreci ne kadar sürer?",
			"Genelde 2-3 gün içinde tamamlanıyor.",
			"Test kartımız 4111 1111 1111 1111, deneyebilir misiniz?",
			"Kart numarası paylaşmayalım lütfen.",
			"Anlaşıldı, teşekkürler.",
		}},
		{"Mehmet Kaya", []string{
			"Toplantı için uygun musunuz?",
			"Yarın 14:00 uygun.",
			"Harika, demo yapalım.",
			"Takvime ekliyorum.",
		}},
		{"Zeynep Çelik", []string{
			"IBAN numaramız TR330006100519786457841326, ödeme için.",
			"Bilgiyi aldım, teşekkürler.",
			"Fatura adresimizi de güncelleyebilir misiniz?",
			"Tabii, muhasebe ekibiyle paylaştım.",
		}},
		{"Can Öztürk", []string{
			"Merhaba, şu bağlantıya bakabilir misiniz? http://bit.ly/3xample",
			"Bu bağlantıyı açmadan önce doğrulayalım.",
			"Tamam, teşekkürler.",
		}},
	}
	nowT := time.Now()
	seq := 0
	for ci, ch := range chats {
		for mi, txt := range ch.msgs {
			seq++
			dayOffset := -(13 - ((ci*3 + mi*2) % 14))
			t := nowT.AddDate(0, 0, dayOffset).Add(time.Duration((9+mi*2)%12)*time.Hour + time.Duration(ci*7)*time.Minute)
			dir := "in"
			if mi%2 == 1 {
				dir = "out"
			}
			ev := models.IngestEvent{
				ID: fmt.Sprintf("seed-%d-%d", ci+1, mi+1), TS: t.UTC().Format(time.RFC3339),
				Chat: ch.chat, From: ch.chat, Direction: dir, Text: txt, Source: "seed",
			}
			a.Store.IngestEvent(ev)
		}
	}
	// Telegram örnekleri (çok kanal gösterimi)
	tgSamples := []struct{ chat, from, text string }{
		{"Telegram Destek", "Deniz", "Merhaba, ürün lisansı hakkında bilgi alabilir miyim?"},
		{"Telegram Destek", "Destek", "Elbette, hangi paketle ilgileniyorsunuz?"},
		{"Telegram Destek", "Deniz", "Kurumsal paket için teklif alabilir miyim?"},
	}
	for i, m := range tgSamples {
		t := nowT.AddDate(0, 0, -(i + 1)).Add(time.Duration(i+10) * time.Hour)
		dir := "in"
		if i%2 == 1 {
			dir = "out"
		}
		a.Store.IngestEvent(models.IngestEvent{
			ID: fmt.Sprintf("seed-tg-%d", i+1), TS: t.UTC().Format(time.RFC3339),
			Chat: m.chat, Channel: "telegram", From: m.from, Direction: dir, Text: m.text, Source: "telegram",
		})
		seq++
	}
	writeJSON(w, 200, map[string]any{"seeded": true, "contacts": len(contactIDs), "messages": seq})
}
