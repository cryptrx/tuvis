package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"tuvis/crm/internal/automation"
	"tuvis/crm/internal/store"
)

const testToken = "test-crm-token"

func newTestServer(t *testing.T) (*httptest.Server, *store.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "api-test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	eng := automation.New(st)
	a := New(st, eng, testToken)
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	return srv, st
}

func doJSON(t *testing.T, method, url, token string, body any) (*http.Response, []byte) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		reader = bytes.NewReader(b)
	} else {
		reader = bytes.NewReader(nil)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("X-CRM-Token", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var buf bytes.Buffer
	buf.ReadFrom(res.Body)
	return res, buf.Bytes()
}

func TestHealthOpenAndAPIProtected(t *testing.T) {
	srv, _ := newTestServer(t)
	res, _ := doJSON(t, "GET", srv.URL+"/api/health", "", nil)
	if res.StatusCode != 200 {
		t.Fatalf("health 200 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/contacts", "", nil)
	if res.StatusCode != 401 {
		t.Fatalf("tokensız 401 olmalı: %d", res.StatusCode)
	}
	res, _ = doJSON(t, "GET", srv.URL+"/api/contacts", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("tokenlı 200 olmalı: %d", res.StatusCode)
	}
}

func TestContactCRUDAndTimeline(t *testing.T) {
	srv, _ := newTestServer(t)
	res, body := doJSON(t, "POST", srv.URL+"/api/contacts", testToken, map[string]any{"name": "Ali Veli", "phone": "+90 532 000 00 00", "tags": []string{"vip"}})
	if res.StatusCode != 201 {
		t.Fatalf("oluşturma 201 olmalı: %d %s", res.StatusCode, body)
	}
	var created map[string]any
	json.Unmarshal(body, &created)
	id := int64(created["id"].(float64))
	res, body = doJSON(t, "GET", srv.URL+"/api/contacts/"+itoa(id), testToken, nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "Ali Veli") {
		t.Fatalf("get başarısız: %d %s", res.StatusCode, body)
	}
	res, _ = doJSON(t, "PUT", srv.URL+"/api/contacts/"+itoa(id), testToken, map[string]any{"name": "Ali V."})
	if res.StatusCode != 200 {
		t.Fatalf("update 200 olmalı: %d", res.StatusCode)
	}
	res, body = doJSON(t, "GET", srv.URL+"/api/contacts/"+itoa(id)+"/timeline", testToken, nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "items") {
		t.Fatalf("timeline başarısız: %d %s", res.StatusCode, body)
	}
	res, _ = doJSON(t, "DELETE", srv.URL+"/api/contacts/"+itoa(id), testToken, nil)
	if res.StatusCode != 204 {
		t.Fatalf("delete 204 olmalı: %d", res.StatusCode)
	}
}

func TestIngestCreatesConversationContactAndRisk(t *testing.T) {
	srv, _ := newTestServer(t)
	res, body := doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{
		"id": "evt-1", "ts": "2026-12-17T10:00:00Z", "chat": "Ayşe Demir", "from": "Ayşe Demir", "direction": "in",
		"text": "kart 4111 1111 1111 1111 ile ödeme",
	})
	if res.StatusCode != 200 {
		t.Fatalf("ingest 200 olmalı: %d %s", res.StatusCode, body)
	}
	if !strings.Contains(string(body), `"risk"`) || !strings.Contains(string(body), "high") {
		t.Fatalf("risk high beklendi: %s", body)
	}
	// aynı id tekrar → duplicate
	res, body = doJSON(t, "POST", srv.URL+"/api/ingest", testToken, map[string]any{"id": "evt-1", "chat": "Ayşe Demir", "text": "tekrar"})
	if res.StatusCode != 200 || !strings.Contains(string(body), `"duplicate":true`) {
		t.Fatalf("duplicate beklendi: %d %s", res.StatusCode, body)
	}
	res, body = doJSON(t, "GET", srv.URL+"/api/conversations", testToken, nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "Ayşe Demir") {
		t.Fatalf("sohbet oluşmadı: %s", body)
	}
	res, body = doJSON(t, "GET", srv.URL+"/api/contacts", testToken, nil)
	if !strings.Contains(string(body), "Ayşe Demir") {
		t.Fatalf("otomatik kişi oluşmadı: %s", body)
	}
	res, body = doJSON(t, "GET", srv.URL+"/api/dlp/alerts", testToken, nil)
	if !strings.Contains(string(body), "credit_card") {
		t.Fatalf("DLP alarmı yok: %s", body)
	}
}

func TestDashboardHasSeries(t *testing.T) {
	srv, _ := newTestServer(t)
	doJSON(t, "POST", srv.URL+"/api/seed", testToken, map[string]any{})
	res, body := doJSON(t, "GET", srv.URL+"/api/dashboard?days=14", testToken, nil)
	if res.StatusCode != 200 {
		t.Fatalf("dashboard 200 olmalı: %d", res.StatusCode)
	}
	var d map[string]any
	json.Unmarshal(body, &d)
	for _, key := range []string{"kpi", "daily", "hourly", "pipeline", "topChats", "riskBreakdown"} {
		if _, ok := d[key]; !ok {
			t.Errorf("dashboard'da %s yok", key)
		}
	}
	daily := d["daily"].([]any)
	if len(daily) != 14 {
		t.Errorf("14 günlük seri beklendi: %d", len(daily))
	}
	if d["kpi"].(map[string]any)["contacts"].(float64) < 4 {
		t.Errorf("seed kişileri yok: %v", d["kpi"])
	}
}

func TestStaticAndSPA(t *testing.T) {
	srv, _ := newTestServer(t)
	res, body := doJSON(t, "GET", srv.URL+"/", "", nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "Tuvis CRM") {
		t.Fatalf("index servis edilmedi: %d", res.StatusCode)
	}
	res, body = doJSON(t, "GET", srv.URL+"/vendor/daisyui.css", "", nil)
	if res.StatusCode != 200 || len(body) < 1000 {
		t.Fatalf("daisyui.css servis edilmedi: %d %d", res.StatusCode, len(body))
	}
	res, body = doJSON(t, "GET", srv.URL+"/vendor/apexcharts.min.js", "", nil)
	if res.StatusCode != 200 || len(body) < 10000 {
		t.Fatalf("apexcharts servis edilmedi: %d", res.StatusCode)
	}
}

func TestExportCSV(t *testing.T) {
	srv, _ := newTestServer(t)
	doJSON(t, "POST", srv.URL+"/api/seed", testToken, map[string]any{})
	res, body := doJSON(t, "GET", srv.URL+"/api/export?entity=contacts&format=csv", testToken, nil)
	if res.StatusCode != 200 || !strings.Contains(string(body), "id,name") {
		t.Fatalf("CSV export başarısız: %d %s", res.StatusCode, body[:80])
	}
}
