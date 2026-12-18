package store

import (
	"path/filepath"
	"testing"

	"tuvis/crm/internal/models"
)

func openTest(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "store-test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func TestIngestDedupeAndAutoContact(t *testing.T) {
	st := openTest(t)
	ev := models.IngestEvent{ID: "x1", Chat: "+90 532 111 22 33", From: "+90 532 111 22 33", Direction: "in", Text: "Merhaba", TS: "2026-12-17T10:00:00Z"}
	r1, err := st.IngestEvent(ev)
	if err != nil || !r1.Created || r1.Duplicate {
		t.Fatalf("ilk ingest: %+v %v", r1, err)
	}
	if r1.ContactID == nil {
		t.Fatal("otomatik kişi oluşmalıydı")
	}
	r2, err := st.IngestEvent(ev)
	if err != nil || !r2.Duplicate || r2.Created {
		t.Fatalf("tekrar ingest duplicate olmalı: %+v %v", r2, err)
	}
	msgs, total, _ := st.ListMessages(MessageFilter{Limit: 10})
	if total != 1 || len(msgs) != 1 {
		t.Fatalf("tek mesaj olmalı: total=%d", total)
	}
	convs, _ := st.ListConversations("")
	if len(convs) != 1 || convs[0].MessageCount != 1 || convs[0].Unread != 1 {
		t.Fatalf("sohbet sayacı: %+v", convs)
	}
	if err := st.MarkConversationRead(convs[0].ID); err != nil {
		t.Fatal(err)
	}
	conv, _ := st.GetConversation(convs[0].ID)
	if conv.Unread != 0 {
		t.Fatalf("okundu işaretlenmedi: %+v", conv)
	}
}

func TestPhoneMatching(t *testing.T) {
	st := openTest(t)
	if _, err := st.CreateContact(models.Contact{Name: "Ali", Phone: "0532 999 88 77"}); err != nil {
		t.Fatal(err)
	}
	r, err := st.IngestEvent(models.IngestEvent{ID: "p1", Chat: "+90 532 999 88 77", From: "+90 532 999 88 77", Direction: "in", Text: "selam"})
	if err != nil {
		t.Fatal(err)
	}
	if r.ContactID == nil {
		t.Fatal("telefonla mevcut kişi eşleşmeliydi")
	}
	c, _ := st.GetContact(*r.ContactID)
	if c.Name != "Ali" {
		t.Fatalf("yanlış kişi: %+v", c)
	}
}

func TestDlpQuarantine(t *testing.T) {
	st := openTest(t)
	_, err := st.SaveSettings(models.Settings{DLP: models.DLPSettings{Enabled: true, Mode: "quarantine", Keywords: []string{}}, Currency: "TRY"})
	if err != nil {
		t.Fatal(err)
	}
	r, err := st.IngestEvent(models.IngestEvent{ID: "q1", Chat: "Ayşe", Direction: "in", Text: "kart 4111 1111 1111 1111"})
	if err != nil {
		t.Fatal(err)
	}
	if !r.Quarantine || r.Message.Risk.Level != "medium" {
		t.Fatalf("karantina bekleniyordu: %+v", r)
	}
	if r.Message.Text == "kart 4111 1111 1111 1111" {
		t.Fatal("karantinada ham içerik saklanmamalı")
	}
	if r.Message.Text[:19] != "[DLP karantinası] " {
		t.Fatalf("karantina etiketi: %q", r.Message.Text)
	}
}

func TestAssignConversationAndDealStageHook(t *testing.T) {
	st := openTest(t)
	c1, _ := st.CreateContact(models.Contact{Name: "Bir"})
	c2, _ := st.CreateContact(models.Contact{Name: "İki"})
	// konuşma oluştur
	r, _ := st.IngestEvent(models.IngestEvent{ID: "a1", Chat: "Bilinmeyen", Direction: "in", Text: "merhaba"})
	if err := st.AssignConversation(r.ConvID, c1.ID); err != nil {
		t.Fatal(err)
	}
	conv, _ := st.GetConversation(r.ConvID)
	if conv.ContactID == nil || *conv.ContactID != c1.ID {
		t.Fatalf("kişi bağlanmadı: %+v", conv)
	}
	if err := st.AssignConversation(r.ConvID, c2.ID); err != nil {
		t.Fatal(err)
	}
	conv, _ = st.GetConversation(r.ConvID)
	if *conv.ContactID != c2.ID {
		t.Fatalf("kişi değişmedi")
	}

	d, err := st.CreateDeal(models.Deal{Title: "Test", ContactID: &c2.ID, Stage: "new", Amount: 100})
	if err != nil {
		t.Fatal(err)
	}
	var from, to string
	st.AfterDealStage = func(deal models.Deal, f, n string) { from, to = f, n }
	if _, err := st.UpdateDealStage(d.ID, "proposal"); err != nil {
		t.Fatal(err)
	}
	if from != "new" || to != "proposal" {
		t.Fatalf("aşama kancası: %s→%s", from, to)
	}
}

func TestDashboardSeries(t *testing.T) {
	st := openTest(t)
	for i, txt := range []string{"merhaba", "fiyat nedir", "kart 4111 1111 1111 1111"} {
		_, _ = st.IngestEvent(models.IngestEvent{ID: "d" + string(rune('1'+i)), Chat: "K", Direction: "in", Text: txt, TS: "2026-12-17T1" + string(rune('0'+i)) + ":00:00Z"})
	}
	d, err := st.GetDashboard(7)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Daily) != 7 || len(d.Hourly) != 24 {
		t.Fatalf("seri uzunlukları: daily=%d hourly=%d", len(d.Daily), len(d.Hourly))
	}
	if d.KPI.Messages != 3 || d.KPI.FlaggedTotal != 1 {
		t.Fatalf("KPI: %+v", d.KPI)
	}
	if d.RiskBreakdown["medium"] != 1 {
		t.Fatalf("risk dağılımı: %+v", d.RiskBreakdown)
	}
	if len(d.Pipeline) != 7 {
		t.Fatalf("pipeline 7 aşama: %d", len(d.Pipeline))
	}
	if len(d.TopChats) == 0 || d.TopChats[0].Chat != "K" {
		t.Fatalf("top chats: %+v", d.TopChats)
	}
}

func TestContactTimeline(t *testing.T) {
	st := openTest(t)
	c, _ := st.CreateContact(models.Contact{Name: "Zaman"})
	_, _ = st.IngestEvent(models.IngestEvent{ID: "t1", Chat: "Zaman", Direction: "in", Text: "ilk"})
	cid := c.ID
	if _, err := st.CreateActivity(models.Activity{Subject: "Görev", ContactID: &cid}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateDeal(models.Deal{Title: "Fırsat", ContactID: &cid}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateCase(models.Case{Subject: "Vaka", ContactID: &cid}); err != nil {
		t.Fatal(err)
	}
	items, err := st.ContactTimeline(cid)
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]int{}
	for _, it := range items {
		kinds[it.Kind]++
	}
	for _, k := range []string{"message", "activity", "deal", "case"} {
		if kinds[k] == 0 {
			t.Errorf("timeline'da %s yok: %v", k, kinds)
		}
	}
}
