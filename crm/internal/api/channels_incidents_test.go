package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestTelegramWebhookCreatesTelegramMessage(t *testing.T) {
	srv, _ := newTestServer(t)
	update := map[string]any{
		"message": map[string]any{
			"message_id": 42, "date": 1700000000, "text": "Merhaba Telegram",
			"chat": map[string]any{"id": 12345, "type": "private", "first_name": "Deniz", "last_name": "Yılmaz"},
			"from": map[string]any{"id": 12345, "first_name": "Deniz", "last_name": "Yılmaz"},
		},
	}
	res, body := doJSON(t, "POST", srv.URL+"/api/channels/telegram/webhook", "", update)
	if res.StatusCode != 200 || !strings.Contains(string(body), `"created":true`) {
		t.Fatalf("webhook başarısız: %d %s", res.StatusCode, body)
	}
	// idempotent: aynı güncelleme tekrar → duplicate
	res, body = doJSON(t, "POST", srv.URL+"/api/channels/telegram/webhook", "", update)
	if res.StatusCode != 200 || !strings.Contains(string(body), `"duplicate":true`) {
		t.Fatalf("duplicate beklendi: %d %s", res.StatusCode, body)
	}
	// mesajlar telegram kanalında
	_, body = doJSON(t, "GET", srv.URL+"/api/messages?channel=telegram", testToken, nil)
	if !strings.Contains(string(body), "Merhaba Telegram") {
		t.Fatalf("telegram mesajı yok: %s", body)
	}
	_, body = doJSON(t, "GET", srv.URL+"/api/messages?channel=whatsapp", testToken, nil)
	if strings.Contains(string(body), "Merhaba Telegram") {
		t.Fatalf("telegram mesajı whatsapp filtresinde görünmemeli: %s", body)
	}
}

func TestChannelsEndpoint(t *testing.T) {
	srv, _ := newTestServer(t)
	doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "ch-wa", "chat": "Ali", "text": "selam"})
	doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "ch-tg", "chat": "Veli", "channel": "telegram", "text": "merhaba"})
	res, body := doJSON(t, "GET", srv.URL+"/api/channels", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("channels: %d", res.StatusCode)
	}
	var out struct {
		Items []struct {
			Channel       string `json:"channel"`
			Messages      int    `json:"messages"`
			Conversations int    `json:"conversations"`
		} `json:"items"`
	}
	json.Unmarshal(body, &out)
	found := map[string]int{}
	for _, it := range out.Items {
		found[it.Channel] = it.Messages
	}
	if found["whatsapp"] != 1 || found["telegram"] != 1 {
		t.Fatalf("kanal sayıları: %v", found)
	}
	// yetkisiz
	res, _ = doJSON(t, "GET", srv.URL+"/api/channels", "", nil)
	if res.StatusCode != 401 {
		t.Fatalf("tokensız channels 401: %d", res.StatusCode)
	}
}

func TestIncidentLifecycleFromDlp(t *testing.T) {
	srv, _ := newTestServer(t)
	// varsayılan autoIncidentRisk=medium; kart numarası medium risk üretir
	res, body := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{
		"id": "inc-1", "chat": "Ayşe", "direction": "in", "text": "kart 4111 1111 1111 1111",
	})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"incidentIds"`) {
		t.Fatalf("ingest incident üretmeli: %d %s", res.StatusCode, body)
	}
	res, body = doJSON(t, "GET", srv.URL+"/api/incidents", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("incidents: %d", res.StatusCode)
	}
	var list struct {
		Items []map[string]any `json:"items"`
	}
	json.Unmarshal(body, &list)
	if len(list.Items) == 0 {
		t.Fatalf("incident yok: %s", body)
	}
	id := int64(list.Items[0]["id"].(float64))
	if list.Items[0]["status"] != "open" {
		t.Fatalf("status open olmalı: %v", list.Items[0]["status"])
	}
	// çöz
	res, body = doJSON(t, "PUT", srv.URL+"/api/incidents/"+itoa(id), testToken, map[string]any{"status": "resolved", "resolution": "yanlış pozitif"})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"resolved"`) {
		t.Fatalf("resolve: %d %s", res.StatusCode, body)
	}
	// sil
	res, _ = doJSON(t, "DELETE", srv.URL+"/api/incidents/"+itoa(id), testToken, nil)
	if res.StatusCode != 204 {
		t.Fatalf("delete: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/incidents/"+itoa(id), testToken, nil)
	if res.StatusCode != 404 {
		t.Fatalf("silinen olay 404: %d", res.StatusCode)
	}
}

func TestURLPolicyAndChannel(t *testing.T) {
	srv, _ := newTestServer(t)
	res, _ := doJSON(t, "PUT", srv.URL+"/api/settings", testToken, map[string]any{
		"company": "Test", "currency": "TRY",
		"dlp":       map[string]any{"enabled": true, "mode": "monitor", "keywords": []string{}},
		"urlPolicy": map[string]any{"enabled": true, "action": "quarantine", "blocklist": []string{"evil.example", "*.bad"}, "allowlist": []string{}},
	})
	if res.StatusCode != 200 {
		t.Fatalf("settings: %d", res.StatusCode)
	}
	res, body := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{
		"id": "url-1", "chat": "Zeynep", "channel": "telegram", "text": "şuna bak https://evil.example/x",
	})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"quarantine":true`) {
		t.Fatalf("URL karantinası beklendi: %d %s", res.StatusCode, body)
	}
	_, msg := doJSON(t, "GET", srv.URL+"/api/messages?channel=telegram&q=URL", testToken, nil)
	if !strings.Contains(string(msg), "URL politikası karantinası") {
		t.Fatalf("karantina metni: %s", msg)
	}
	_, inc := doJSON(t, "GET", srv.URL+"/api/incidents?severity=high", testToken, nil)
	var list struct {
		Items []map[string]any `json:"items"`
	}
	json.Unmarshal(inc, &list)
	if len(list.Items) == 0 || list.Items[0]["kind"] != "url" {
		t.Fatalf("url olayı yok: %s", inc)
	}
	// temiz URL → geçer
	res, body = doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "url-2", "chat": "Zeynep", "channel": "telegram", "text": "https://acme.com/urun"})
	if strings.Contains(string(body), `"quarantine":true`) {
		t.Fatalf("temiz URL karantinaya alınmamalı: %s", body)
	}
}

func TestDashboardIncludesChannelsAndIncidentTrend(t *testing.T) {
	srv, _ := newTestServer(t)
	doJSON(t, "POST", srv.URL+"/api/seed", testToken, map[string]any{})
	_, body := doJSON(t, "GET", srv.URL+"/api/dashboard?days=14", testToken, nil)
	var d map[string]any
	json.Unmarshal(body, &d)
	if _, ok := d["channels"]; !ok {
		t.Fatalf("channels alanı yok: %s", string(body)[:200])
	}
	if _, ok := d["incidentTrend"]; !ok {
		t.Fatalf("incidentTrend alanı yok")
	}
	ch := d["channels"].([]any)
	if len(ch) < 2 {
		t.Fatalf("seed 2 kanal olmalı: %v", ch)
	}
	names := map[string]bool{}
	for _, c := range ch {
		names[c.(map[string]any)["channel"].(string)] = true
	}
	if !names["whatsapp"] || !names["telegram"] {
		t.Fatalf("kanal dağılımı: %v", names)
	}
	kpi := d["kpi"].(map[string]any)
	if _, ok := kpi["openIncidents"]; !ok {
		t.Fatalf("openIncidents KPI yok")
	}
	// seed sonrası en az bir olay olmalı (DLP riskleri + bit.ly url)
	_, incBody := doJSON(t, "GET", srv.URL+"/api/incidents", testToken, nil)
	var inc struct {
		Total int `json:"total"`
	}
	json.Unmarshal(incBody, &inc)
	if inc.Total == 0 {
		t.Fatalf("seed olay üretmeli: %s", incBody)
	}
	_ = fmt.Sprint(inc.Total)
}
