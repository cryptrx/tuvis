package automation

import (
	"path/filepath"
	"testing"

	"tuvis/crm/internal/models"
	"tuvis/crm/internal/store"
)

func newTestStore(t *testing.T) *store.Store {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "crm-test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func TestMatchEventConditions(t *testing.T) {
	msg := &models.Message{Text: "Fiyat teklifi alabilir miyim?", Direction: "in", Chat: "Ahmet", Risk: models.Risk{Level: "medium"}}
	rule := models.AutomationRule{Enabled: true, Trigger: TriggerMessageIn, Conditions: models.RuleCond{Keywords: []string{"fiyat"}, Direction: "in", MinRisk: "low"}}
	if !MatchEvent(rule, Options{Trigger: TriggerMessageIn, Message: msg}) {
		t.Fatal("eşleşmesi bekleniyordu")
	}
	if MatchEvent(rule, Options{Trigger: TriggerMessageIn, Message: &models.Message{Text: "merhaba", Direction: "in"}}) {
		t.Fatal("kelime yokken eşleşmemeli")
	}
	if MatchEvent(rule, Options{Trigger: TriggerMessageOut, Message: msg}) {
		t.Fatal("tetikleyici farklıyken eşleşmemeli")
	}
	rule.Conditions.MinRisk = "high"
	if MatchEvent(rule, Options{Trigger: TriggerMessageIn, Message: msg}) {
		t.Fatal("risk düşükken yüksek risk koşulu eşleşmemeli")
	}
}

func TestEngineCreatesTagTaskAndLog(t *testing.T) {
	st := newTestStore(t)
	eng := New(st)
	rule, err := st.CreateRule(models.AutomationRule{
		Name: "Fiyat → görev", Enabled: true, Trigger: TriggerMessageIn,
		Conditions: models.RuleCond{Keywords: []string{"fiyat"}},
		Actions: []models.Action{
			{Type: "add_tag", Value: "fiyat-sordu"},
			{Type: "create_task", Subject: "Teklif hazırla", DueHours: 24, Priority: "high"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.IngestEvent(models.IngestEvent{ID: "m1", Chat: "Ahmet Yılmaz", From: "Ahmet Yılmaz", Direction: "in", Text: "Fiyat nedir?"})
	if err != nil {
		t.Fatal(err)
	}
	contacts, _ := st.ListContacts("", "")
	if len(contacts) != 1 {
		t.Fatalf("otomatik kişi oluşmadı: %d", len(contacts))
	}
	hasTag := false
	for _, tag := range contacts[0].Tags {
		if tag == "fiyat-sordu" {
			hasTag = true
		}
	}
	if !hasTag {
		t.Fatalf("etiket eklenmedi: %v", contacts[0].Tags)
	}
	tasks, _ := st.ListActivities("open", "")
	if len(tasks) != 1 || tasks[0].Subject != "Teklif hazırla" {
		t.Fatalf("görev oluşmadı: %+v", tasks)
	}
	logs, _ := st.ListAutomationLog(10)
	if len(logs) != 1 || logs[0].RuleID != rule.ID {
		t.Fatalf("otomasyon kaydı yok: %+v", logs)
	}
	updated, _ := st.GetRule(rule.ID)
	if updated.RunCount != 1 {
		t.Fatalf("runCount=1 olmalı: %d", updated.RunCount)
	}
	if eng == nil {
		t.Fatal("engine nil")
	}
}

func TestRiskDetectedTriggerAndCase(t *testing.T) {
	st := newTestStore(t)
	New(st)
	_, err := st.CreateRule(models.AutomationRule{
		Name: "DLP → vaka", Enabled: true, Trigger: TriggerRiskDetected,
		Conditions: models.RuleCond{MinRisk: "medium"},
		Actions:    []models.Action{{Type: "create_case", Subject: "DLP inceleme", Priority: "high"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.IngestEvent(models.IngestEvent{ID: "r1", Chat: "Ayşe", From: "Ayşe", Direction: "in", Text: "kart 4111 1111 1111 1111"}); err != nil {
		t.Fatal(err)
	}
	cases, _ := st.ListCases("")
	if len(cases) != 1 {
		t.Fatalf("risk vakası oluşmadı: %+v", cases)
	}
}

func TestWebhookBlocksNonLoopback(t *testing.T) {
	st := newTestStore(t)
	eng := New(st)
	if err := eng.postWebhook(models.Action{URL: "http://example.com/hook"}, Options{}); err == nil {
		t.Fatal("harici host webhook'u engellenmeliydi")
	}
}
