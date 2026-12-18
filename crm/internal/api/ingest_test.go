package api

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestIngestAuthRequired(t *testing.T) {
	srv, _ := newTestServer(t)
	res, _ := doJSON(t, "POST", srv.URL+"/api/ingest", "", map[string]any{"chat": "X", "text": "y"})
	if res.StatusCode != 401 {
		t.Fatalf("tokensız ingest 401 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "POST", srv.URL+"/api/ingest", "yanlis-token", map[string]any{"chat": "X", "text": "y"})
	if res.StatusCode != 401 {
		t.Fatalf("yanlış token 401 olmalı: %d", res.StatusCode)
	}
}

func TestIngestArrayAndWrapper(t *testing.T) {
	srv, _ := newTestServer(t)
	// dizi
	res, body := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, []map[string]any{
		{"id": "a-1", "chat": "Ali", "direction": "in", "text": "birinci"},
		{"id": "a-2", "chat": "Ali", "direction": "out", "text": "ikinci"},
	})
	if res.StatusCode != 200 {
		t.Fatalf("dizi ingest: %d %s", res.StatusCode, body)
	}
	if !strings.Contains(string(body), `"count":2`) {
		t.Fatalf("count 2 bekleniyordu: %s", body)
	}
	// {events:[...]} sarmalı
	res, body = doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{
		"events": []map[string]any{
			{"id": "w-1", "chat": "Veli", "direction": "in", "text": "sarmal"},
			{"id": "w-2", "chat": "Veli", "direction": "in", "text": "sarmal 2"},
		},
	})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"count":2`) {
		t.Fatalf("sarmal ingest: %d %s", res.StatusCode, body)
	}
	// toplam 4 mesaj
	_, body = doJSON(t, "GET", srv.URL+"/api/messages?limit=100", testToken, nil)
	var listing struct {
		Total int `json:"total"`
	}
	json.Unmarshal(body, &listing)
	if listing.Total != 4 {
		t.Fatalf("toplam 4 mesaj olmalı: %d", listing.Total)
	}
}

func TestIngestInvalidAndEmpty(t *testing.T) {
	srv, _ := newTestServer(t)
	res, _ := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"chat": "Ali", "text": "   "})
	if res.StatusCode != 400 {
		t.Fatalf("boş metin 400 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"events": []any{}})
	if res.StatusCode != 400 {
		t.Fatalf("boş event listesi 400 olmalı: %d", res.StatusCode)
	}
}

func TestIngestRunsDlpQuarantineFromSettings(t *testing.T) {
	srv, _ := newTestServer(t)
	res, _ := doJSON(t, "PUT", srv.URL+"/api/settings", testToken, map[string]any{
		"company": "Test", "currency": "TRY",
		"dlp": map[string]any{"enabled": true, "mode": "quarantine", "keywords": []string{"gizli"}},
	})
	if res.StatusCode != 200 {
		t.Fatalf("settings kaydetme: %d", res.StatusCode)
	}
	res, body := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "q-1", "chat": "K", "direction": "in", "text": "bu gizli yazışma"})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"quarantine":true`) {
		t.Fatalf("karantina bekleniyordu: %d %s", res.StatusCode, body)
	}
	_, listing := doJSON(t, "GET", srv.URL+"/api/messages?flagged=1", testToken, nil)
	if !strings.Contains(string(listing), "[DLP karantinası]") {
		t.Fatalf("karantina metni: %s", listing)
	}
}

func TestConversationAssignAndReadAPI(t *testing.T) {
	srv, _ := newTestServer(t)
	doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "c-1", "chat": "Sohbet X", "direction": "in", "text": "selam"})
	_, convBody := doJSON(t, "GET", srv.URL+"/api/conversations", testToken, nil)
	var convs struct {
		Items []struct {
			ID int64 `json:"id"`
		} `json:"items"`
	}
	json.Unmarshal(convBody, &convs)
	if len(convs.Items) != 1 {
		t.Fatalf("sohbet yok: %s", convBody)
	}
	cid := convs.Items[0].ID
	res, body := doJSON(t, "GET", srv.URL+"/api/conversations/"+itoa(cid), testToken, nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "selam") {
		t.Fatalf("sohbet detayı: %d %s", res.StatusCode, body)
	}
	// yeni kişi oluştur ve sohbete bağla
	_, cbody := doJSON(t, "POST", srv.URL+"/api/contacts", testToken, map[string]any{"name": "Sahip Kişi"})
	var contact map[string]any
	json.Unmarshal(cbody, &contact)
	var contactID = int64(contact["id"].(float64))
	res, _ = doJSON(t, "PUT", srv.URL+"/api/conversations/"+itoa(cid), testToken, map[string]any{"contactId": contactID})
	if res.StatusCode != 200 {
		t.Fatalf("sohbet kişiye bağlanmadı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "POST", srv.URL+"/api/conversations/"+itoa(cid)+"/read", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("okundu: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/conversations/99999", testToken, nil)
	if res.StatusCode != 404 {
		t.Fatalf("olmayan sohbet 404: %d", res.StatusCode)
	}
}

func TestDealStageAndRuleTestAPI(t *testing.T) {
	srv, _ := newTestServer(t)
	_, dbody := doJSON(t, "POST", srv.URL+"/api/deals", testToken, map[string]any{"title": "Teklif", "stage": "new", "amount": 1000})
	var deal map[string]any
	json.Unmarshal(dbody, &deal)
	did := int64(deal["id"].(float64))
	res, body := doJSON(t, "POST", srv.URL+"/api/deals/"+itoa(did)+"/stage", testToken, map[string]any{"stage": "proposal"})
	if res.StatusCode != 200 || !strings.Contains(string(body), "proposal") {
		t.Fatalf("aşama: %d %s", res.StatusCode, body)
	}
	res, _ = doJSON(t, "POST", srv.URL+"/api/deals/"+itoa(did)+"/stage", testToken, map[string]any{"stage": "gecersiz"})
	if res.StatusCode != 400 {
		t.Fatalf("geçersiz aşama 400: %d", res.StatusCode)
	}
	_, rbody := doJSON(t, "POST", srv.URL+"/api/automation/rules", testToken, map[string]any{
		"name": "Fiyat", "enabled": true, "trigger": "message_received",
		"conditions": map[string]any{"keywords": []string{"fiyat"}},
		"actions":    []map[string]any{{"type": "add_tag", "value": "fiyat"}},
	})
	var rule map[string]any
	json.Unmarshal(rbody, &rule)
	rid := int64(rule["id"].(float64))
	res, body = doJSON(t, "POST", srv.URL+"/api/automation/rules/"+itoa(rid)+"/test", testToken, map[string]any{"text": "fiyat listesi", "direction": "in"})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"matched":true`) {
		t.Fatalf("kural testi eşleşmeli: %d %s", res.StatusCode, body)
	}
	res, body = doJSON(t, "POST", srv.URL+"/api/automation/rules/"+itoa(rid)+"/test", testToken, map[string]any{"text": "merhaba", "direction": "in"})
	if !strings.Contains(string(body), `"matched":false`) {
		t.Fatalf("kural testi eşleşmemeli: %s", body)
	}
}

func TestNotFoundAndMethodErrors(t *testing.T) {
	srv, _ := newTestServer(t)
	for _, p := range []string{"/api/contacts/99999", "/api/deals/99999", "/api/activities/99999", "/api/cases/99999", "/api/templates/99999"} {
		res, _ := doJSON(t, "GET", srv.URL+p, testToken, nil)
		// GET tanımlı değilse 405/404; tanımlı olanlar 404 döner
		if res.StatusCode != 404 && res.StatusCode != 405 {
			t.Errorf("%s beklenmeyen durum: %d", p, res.StatusCode)
		}
	}
	res, _ := doJSON(t, "POST", srv.URL+"/api/contacts", testToken, map[string]any{"name": ""})
	if res.StatusCode != 400 {
		t.Fatalf("boş isim 400 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/export?entity=bilinmeyen", testToken, nil)
	if res.StatusCode != 400 {
		t.Fatalf("bilinmeyen export 400 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/export?entity=deals&format=json", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("json export 200 olmalı: %d", res.StatusCode)
	}
}
