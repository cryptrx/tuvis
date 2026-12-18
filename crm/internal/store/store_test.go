package store

import (
	"database/sql"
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

func TestMigrationFromOldSchema(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "old.db")
	// eski şema: conversations(chat UNIQUE) + messages (channel yok)
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT NOT NULL UNIQUE, contact_id INTEGER,
  last_message_at TEXT DEFAULT '', last_text TEXT DEFAULT '',
  message_count INTEGER DEFAULT 0, flagged_count INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id INTEGER NOT NULL, chat TEXT DEFAULT '',
  contact_id INTEGER, direction TEXT DEFAULT 'in', sender TEXT DEFAULT '',
  text TEXT NOT NULL, ts TEXT DEFAULT '', source TEXT DEFAULT '',
  sha256 TEXT DEFAULT '', risk_level TEXT DEFAULT 'none', risk_score INTEGER DEFAULT 0,
  risk_findings TEXT DEFAULT '[]', tags TEXT DEFAULT '[]', created_at TEXT NOT NULL
);
INSERT INTO conversations(id, chat, created_at) VALUES (1, 'Eski Sohbet', '2026-01-01T00:00:00Z');
INSERT INTO messages(id, conversation_id, chat, direction, text, created_at) VALUES ('old-1', 1, 'Eski Sohbet', 'in', 'eski mesaj', '2026-01-01T00:00:00Z');
`)
	db.Close()
	if err != nil {
		t.Fatal(err)
	}
	st, err := Open(path)
	if err != nil {
		t.Fatalf("migration: %v", err)
	}
	defer st.Close()
	// eski mesaj korunur ve channel=whatsapp olur
	msgs, total, err := st.ListMessages(MessageFilter{Limit: 10})
	if err != nil || total != 1 || msgs[0].Channel != "whatsapp" {
		t.Fatalf("eski mesaj: %v total=%d %+v", err, total, msgs)
	}
	// aynı chat adı farklı kanalda yeni sohbet açabilmeli (UNIQUE(channel, chat))
	if _, err := st.IngestEvent(models.IngestEvent{ID: "new-tg", Chat: "Eski Sohbet", Channel: "telegram", Direction: "in", Text: "yeni kanal"}); err != nil {
		t.Fatalf("telegram ingest: %v", err)
	}
	convs, _ := st.ListConversations("")
	if len(convs) != 2 {
		t.Fatalf("iki kanalda aynı sohbet adı iki satır olmalı: %d", len(convs))
	}
}
