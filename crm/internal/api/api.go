// Package api — CRM HTTP API'si ve gömülü SPA servisi.
package api

import (
	"crypto/subtle"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"tuvis/crm/internal/automation"
	"tuvis/crm/internal/dlp"
	"tuvis/crm/internal/models"
	"tuvis/crm/internal/store"
	"tuvis/crm/web"
)

// API — HTTP katmanı.
type API struct {
	Store *store.Store
	Auto  *automation.Engine
	Token string
	mux   *http.ServeMux
	start time.Time
}

// New — API'yi oluşturur.
func New(st *store.Store, eng *automation.Engine, token string) *API {
	a := &API{Store: st, Auto: eng, Token: token, mux: http.NewServeMux(), start: time.Now()}
	a.routes()
	return a
}

// Handler — http.Handler.
func (a *API) Handler() http.Handler { return a.mux }

func (a *API) routes() {
	m := a.mux
	// herkese açık
	m.HandleFunc("GET /api/health", a.health)
	m.HandleFunc("GET /api/auth/check", a.auth(a.checkAuth))

	// dashboard
	m.HandleFunc("GET /api/dashboard", a.auth(a.dashboard))
	m.HandleFunc("GET /api/meta", a.auth(a.meta))

	// contacts
	m.HandleFunc("GET /api/contacts", a.auth(a.listContacts))
	m.HandleFunc("POST /api/contacts", a.auth(a.createContact))
	m.HandleFunc("GET /api/contacts/{id}", a.auth(a.getContact))
	m.HandleFunc("PUT /api/contacts/{id}", a.auth(a.updateContact))
	m.HandleFunc("DELETE /api/contacts/{id}", a.auth(a.deleteContact))
	m.HandleFunc("GET /api/contacts/{id}/timeline", a.auth(a.contactTimeline))
	m.HandleFunc("POST /api/contacts/{id}/tags", a.auth(a.addContactTag))

	// companies
	m.HandleFunc("GET /api/companies", a.auth(a.listCompanies))
	m.HandleFunc("POST /api/companies", a.auth(a.createCompany))
	m.HandleFunc("PUT /api/companies/{id}", a.auth(a.updateCompany))
	m.HandleFunc("DELETE /api/companies/{id}", a.auth(a.deleteCompany))

	// conversations & messages
	m.HandleFunc("GET /api/conversations", a.auth(a.listConversations))
	m.HandleFunc("GET /api/conversations/{id}", a.auth(a.getConversation))
	m.HandleFunc("PUT /api/conversations/{id}", a.auth(a.updateConversation))
	m.HandleFunc("POST /api/conversations/{id}/read", a.auth(a.readConversation))
	m.HandleFunc("GET /api/messages", a.auth(a.listMessages))

	// deals
	m.HandleFunc("GET /api/deals", a.auth(a.listDeals))
	m.HandleFunc("POST /api/deals", a.auth(a.createDeal))
	m.HandleFunc("PUT /api/deals/{id}", a.auth(a.updateDeal))
	m.HandleFunc("DELETE /api/deals/{id}", a.auth(a.deleteDeal))
	m.HandleFunc("POST /api/deals/{id}/stage", a.auth(a.dealStage))

	// activities
	m.HandleFunc("GET /api/activities", a.auth(a.listActivities))
	m.HandleFunc("POST /api/activities", a.auth(a.createActivity))
	m.HandleFunc("PUT /api/activities/{id}", a.auth(a.updateActivity))
	m.HandleFunc("DELETE /api/activities/{id}", a.auth(a.deleteActivity))

	// cases
	m.HandleFunc("GET /api/cases", a.auth(a.listCases))
	m.HandleFunc("POST /api/cases", a.auth(a.createCase))
	m.HandleFunc("PUT /api/cases/{id}", a.auth(a.updateCase))
	m.HandleFunc("DELETE /api/cases/{id}", a.auth(a.deleteCase))

	// templates
	m.HandleFunc("GET /api/templates", a.auth(a.listTemplates))
	m.HandleFunc("POST /api/templates", a.auth(a.createTemplate))
	m.HandleFunc("PUT /api/templates/{id}", a.auth(a.updateTemplate))
	m.HandleFunc("DELETE /api/templates/{id}", a.auth(a.deleteTemplate))

	// automation
	m.HandleFunc("GET /api/automation/rules", a.auth(a.listRules))
	m.HandleFunc("POST /api/automation/rules", a.auth(a.createRule))
	m.HandleFunc("PUT /api/automation/rules/{id}", a.auth(a.updateRule))
	m.HandleFunc("DELETE /api/automation/rules/{id}", a.auth(a.deleteRule))
	m.HandleFunc("GET /api/automation/log", a.auth(a.listAutomationLog))
	m.HandleFunc("POST /api/automation/rules/{id}/test", a.auth(a.testRule))

	// incidents (güvenlik olayları)
	m.HandleFunc("GET /api/incidents", a.auth(a.listIncidents))
	m.HandleFunc("POST /api/incidents", a.auth(a.createIncident))
	m.HandleFunc("GET /api/incidents/{id}", a.auth(a.getIncident))
	m.HandleFunc("PUT /api/incidents/{id}", a.auth(a.updateIncident))
	m.HandleFunc("DELETE /api/incidents/{id}", a.auth(a.deleteIncident))

	// channels (kanal merkezi + webhook'lar)
	m.HandleFunc("GET /api/channels", a.auth(a.channels))
	m.HandleFunc("POST /api/channels/telegram/webhook", a.telegramWebhook)

	// ingest & dlp & settings & export & seed
	m.HandleFunc("POST /api/ingest", a.ingest)
	m.HandleFunc("GET /api/dlp/alerts", a.auth(a.dlpAlerts))
	m.HandleFunc("GET /api/settings", a.auth(a.getSettings))
	m.HandleFunc("PUT /api/settings", a.auth(a.putSettings))
	m.HandleFunc("GET /api/export", a.auth(a.exportData))
	m.HandleFunc("POST /api/seed", a.auth(a.seed))

	// static SPA (gömülü)
	sub, _ := fs.Sub(web.FS, ".")
	fileServer := http.FileServer(http.FS(sub))
	m.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p == "/" || p == "/index.html" {
			serveEmbedded(w, r, "index.html", "text/html; charset=utf-8")
			return
		}
		if strings.HasPrefix(p, "/vendor/") || p == "/app.js" || p == "/style.css" {
			// path traversal koruması: temiz path kullan
			clean := strings.TrimPrefix(p, "/")
			if strings.Contains(clean, "..") {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("cache-control", "no-cache")
			fileServer.ServeHTTP(w, r)
			return
		}
		// Bilinmeyen /api/* yolları SPA HTML'i değil, JSON 404 döner.
		if strings.HasPrefix(p, "/api/") {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		// bilinmeyen GET → SPA index (hash routing kullanılıyor ama olsun)
		serveEmbedded(w, r, "index.html", "text/html; charset=utf-8")
	})
}

func serveEmbedded(w http.ResponseWriter, r *http.Request, name, ctype string) {
	data, err := web.FS.ReadFile(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("content-type", ctype)
	w.Header().Set("cache-control", "no-cache")
	w.Header().Set("x-content-type-options", "nosniff")
	w.Write(data)
}

// ---------- helpers ----------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(status)
	if v != nil {
		json.NewEncoder(w).Encode(v)
	}
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return false
	}
	return true
}

func pathID(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

func (a *API) tokenOK(r *http.Request) bool {
	if a.Token == "" {
		return true
	}
	tok := r.Header.Get("X-CRM-Token")
	if tok == "" {
		if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
			tok = strings.TrimPrefix(h, "Bearer ")
		}
	}
	return len(tok) == len(a.Token) && subtle.ConstantTimeCompare([]byte(tok), []byte(a.Token)) == 1
}

func (a *API) auth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !a.tokenOK(r) {
			writeErr(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next(w, r)
	}
}

// ---------- health/auth/meta ----------

func (a *API) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{
		"ok": true, "service": "tuvis-crm", "version": "1.0.0",
		"uptimeSeconds": int(time.Since(a.start).Seconds()),
	})
}

func (a *API) checkAuth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{"ok": true})
}

func (a *API) meta(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{
		"stages": []map[string]any{
			{"id": "new", "label": "Yeni", "color": "info"},
			{"id": "contacted", "label": "İletişimde", "color": "primary"},
			{"id": "qualified", "label": "Nitelikli", "color": "secondary"},
			{"id": "proposal", "label": "Teklif", "color": "accent"},
			{"id": "negotiation", "label": "Pazarlık", "color": "warning"},
			{"id": "won", "label": "Kazanıldı", "color": "success"},
			{"id": "lost", "label": "Kaybedildi", "color": "error"},
		},
		"triggers": []map[string]string{
			{"id": automation.TriggerMessageIn, "label": "Gelen mesaj"},
			{"id": automation.TriggerMessageOut, "label": "Giden mesaj"},
			{"id": automation.TriggerRiskDetected, "label": "DLP riski algılandı"},
			{"id": automation.TriggerContactNew, "label": "Yeni kişi"},
			{"id": automation.TriggerDealStage, "label": "Fırsat aşaması değişti"},
		},
		"actions": []map[string]string{
			{"id": "add_tag", "label": "Kişiye etiket ekle"},
			{"id": "create_task", "label": "Görev oluştur"},
			{"id": "create_case", "label": "Vaka oluştur"},
			{"id": "move_deal_stage", "label": "Fırsat aşamasını taşı"},
			{"id": "set_contact_owner", "label": "Kişi sahibini ata"},
			{"id": "webhook", "label": "Webhook çağır"},
		},
		"activityTypes": []string{"task", "call", "meeting", "note", "email"},
		"priorities":    []string{"low", "medium", "high", "urgent"},
		"caseStatuses":  []string{"open", "pending", "closed"},
		"riskLevels":    []string{"none", "low", "medium", "high"},
	})
}

func channelList() []map[string]string {
	out := []map[string]string{}
	order := []string{"whatsapp", "telegram", "imessage", "wechat", "line", "signal", "slack", "teams", "sms", "rcs", "email", "call", "web"}
	for _, id := range order {
		out = append(out, map[string]string{"id": id, "label": models.ChannelLabel(id)})
	}
	return out
}

// ---------- channels ----------

func (a *API) channels(w http.ResponseWriter, r *http.Request) {
	stats, err := a.Store.ChannelStats()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": stats, "total": len(stats)})
}

// telegramWebhook — Telegram Bot API webhook alıcısı (kanal: telegram).
// TELEGRAM_WEBHOOK_SECRET tanımlıysa X-Telegram-Bot-Api-Secret-Token başlığı zorunludur.
func (a *API) telegramWebhook(w http.ResponseWriter, r *http.Request) {
	if secret := os.Getenv("TELEGRAM_WEBHOOK_SECRET"); secret != "" {
		if r.Header.Get("X-Telegram-Bot-Api-Secret-Token") != secret {
			writeErr(w, 401, "unauthorized")
			return
		}
	}
	var upd struct {
		Message *struct {
			MessageID int64  `json:"message_id"`
			Date      int64  `json:"date"`
			Text      string `json:"text"`
			Caption   string `json:"caption"`
			Chat      struct {
				ID        int64  `json:"id"`
				Type      string `json:"type"`
				Title     string `json:"title"`
				Username  string `json:"username"`
				FirstName string `json:"first_name"`
				LastName  string `json:"last_name"`
			} `json:"chat"`
			From struct {
				ID        int64  `json:"id"`
				Username  string `json:"username"`
				FirstName string `json:"first_name"`
				LastName  string `json:"last_name"`
			} `json:"from"`
		} `json:"message"`
		EditedMessage *struct {
			MessageID int64  `json:"message_id"`
			Date      int64  `json:"date"`
			Text      string `json:"text"`
			Chat      struct {
				ID        int64  `json:"id"`
				Title     string `json:"title"`
				Username  string `json:"username"`
				FirstName string `json:"first_name"`
				LastName  string `json:"last_name"`
			} `json:"chat"`
			From struct {
				ID        int64  `json:"id"`
				Username  string `json:"username"`
				FirstName string `json:"first_name"`
				LastName  string `json:"last_name"`
			} `json:"from"`
		} `json:"edited_message"`
		ChannelPost *struct {
			MessageID int64  `json:"message_id"`
			Date      int64  `json:"date"`
			Text      string `json:"text"`
			Chat      struct {
				ID    int64  `json:"id"`
				Title string `json:"title"`
			} `json:"chat"`
		} `json:"channel_post"`
	}
	if !readBody(w, r, &upd) {
		return
	}
	chatID := int64(0)
	msgID := int64(0)
	chatName, sender, text := "", "", ""
	date := time.Now().Unix()
	if m := upd.Message; m != nil {
		chatID, msgID, date = m.Chat.ID, m.MessageID, m.Date
		chatName = telegramChatName(m.Chat.Title, m.Chat.Username, m.Chat.FirstName, m.Chat.LastName, m.Chat.ID)
		sender = telegramPerson(m.From.FirstName, m.From.LastName, m.From.Username, m.From.ID)
		text = m.Text
		if text == "" {
			text = m.Caption
		}
	} else if m := upd.EditedMessage; m != nil {
		chatID, msgID, date = m.Chat.ID, m.MessageID, m.Date
		chatName = telegramChatName(m.Chat.Title, m.Chat.Username, m.Chat.FirstName, m.Chat.LastName, m.Chat.ID)
		sender = telegramPerson(m.From.FirstName, m.From.LastName, m.From.Username, m.From.ID)
		text = m.Text
	} else if p := upd.ChannelPost; p != nil {
		chatID, msgID, date = p.Chat.ID, p.MessageID, p.Date
		chatName = p.Chat.Title
		if chatName == "" {
			chatName = fmt.Sprintf("tg-%d", p.Chat.ID)
		}
		sender = chatName
		text = p.Text
	}
	if text == "" || chatID == 0 {
		// Bot'un anlayamayacağı güncelleme (üye değişimi vb.) — yine de 200 dön.
		writeJSON(w, 200, map[string]any{"ok": true, "skipped": true})
		return
	}
	ev := models.IngestEvent{
		ID:        fmt.Sprintf("tg-%d-%d", chatID, msgID),
		TS:        time.Unix(date, 0).UTC().Format(time.RFC3339),
		Chat:      chatName,
		Channel:   "telegram",
		From:      sender,
		Direction: "in",
		Text:      text,
		Source:    "telegram",
	}
	res, err := a.Store.IngestEvent(ev)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "created": res.Created, "duplicate": res.Duplicate, "conversationId": res.ConvID})
}

func telegramChatName(title, username, first, last string, id int64) string {
	if title != "" {
		return title
	}
	if username != "" {
		return "@" + username
	}
	name := strings.TrimSpace(first + " " + last)
	if name != "" {
		return name
	}
	return fmt.Sprintf("tg-%d", id)
}

func telegramPerson(first, last, username string, id int64) string {
	name := strings.TrimSpace(first + " " + last)
	if name != "" {
		return name
	}
	if username != "" {
		return "@" + username
	}
	return fmt.Sprintf("tg-%d", id)
}

// ---------- incidents ----------

func (a *API) listIncidents(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	items, err := a.Store.ListIncidents(q.Get("status"), q.Get("severity"), q.Get("channel"), q.Get("q"), limit)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": items, "total": len(items)})
}

func (a *API) createIncident(w http.ResponseWriter, r *http.Request) {
	var in models.Incident
	if !readBody(w, r, &in) {
		return
	}
	out, err := a.Store.CreateIncident(in)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) getIncident(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	in, err := a.Store.GetIncident(id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, in)
}

func (a *API) updateIncident(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var in models.Incident
	if !readBody(w, r, &in) {
		return
	}
	out, err := a.Store.UpdateIncident(id, in)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteIncident(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteIncident(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

func (a *API) dashboard(w http.ResponseWriter, r *http.Request) {
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	d, err := a.Store.GetDashboard(days)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, d)
}

// ---------- contacts ----------

func (a *API) listContacts(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListContacts(r.URL.Query().Get("q"), r.URL.Query().Get("tag"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createContact(w http.ResponseWriter, r *http.Request) {
	var c models.Contact
	if !readBody(w, r, &c) {
		return
	}
	out, err := a.Store.CreateContact(c)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) getContact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	c, err := a.Store.GetContact(id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	// ilişkili fırsat/vaka/aktivite sayısı ekle
	deals, _ := a.Store.ListDeals("", "")
	contactDeals := []models.Deal{}
	for _, d := range deals {
		if d.ContactID != nil && *d.ContactID == c.ID {
			contactDeals = append(contactDeals, d)
		}
	}
	writeJSON(w, 200, map[string]any{"contact": c, "deals": contactDeals})
}

func (a *API) updateContact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var c models.Contact
	if !readBody(w, r, &c) {
		return
	}
	out, err := a.Store.UpdateContact(id, c)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteContact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteContact(id); errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	} else if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

func (a *API) contactTimeline(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	items, err := a.Store.ContactTimeline(id)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

func (a *API) addContactTag(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var body struct {
		Tag string `json:"tag"`
	}
	if !readBody(w, r, &body) {
		return
	}
	if err := a.Store.AddContactTag(id, body.Tag); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	c, _ := a.Store.GetContact(id)
	writeJSON(w, 200, c)
}

// ---------- companies ----------

func (a *API) listCompanies(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListCompanies(r.URL.Query().Get("q"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createCompany(w http.ResponseWriter, r *http.Request) {
	var c models.Company
	if !readBody(w, r, &c) {
		return
	}
	out, err := a.Store.CreateCompany(c)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateCompany(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var c models.Company
	if !readBody(w, r, &c) {
		return
	}
	out, err := a.Store.UpdateCompany(id, c)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteCompany(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteCompany(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

// ---------- conversations & messages ----------

func (a *API) listConversations(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListConversationsByChannel(r.URL.Query().Get("channel"), r.URL.Query().Get("q"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) getConversation(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	conv, err := a.Store.GetConversation(id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	msgs, _ := a.Store.ConversationMessages(id, 500)
	var contact *models.Contact
	if conv.ContactID != nil {
		if c, err := a.Store.GetContact(*conv.ContactID); err == nil {
			contact = &c
		}
	}
	writeJSON(w, 200, map[string]any{"conversation": conv, "messages": msgs, "contact": contact})
}

func (a *API) updateConversation(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var body struct {
		ContactID int64 `json:"contactId"`
	}
	if !readBody(w, r, &body) {
		return
	}
	if err := a.Store.AssignConversation(id, body.ContactID); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	conv, _ := a.Store.GetConversation(id)
	writeJSON(w, 200, conv)
}

func (a *API) readConversation(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.MarkConversationRead(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}

func (a *API) listMessages(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	f := store.MessageFilter{
		Q: q.Get("q"), Chat: q.Get("chat"), Channel: q.Get("channel"), Direction: q.Get("direction"),
		Risk: q.Get("risk"), Flagged: q.Get("flagged") == "1" || q.Get("flagged") == "true",
		Limit: limit, Offset: offset, After: q.Get("after"),
	}
	out, total, err := a.Store.ListMessages(f)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": total, "limit": f.Limit, "offset": f.Offset})
}

// ---------- deals ----------

func (a *API) listDeals(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListDeals(r.URL.Query().Get("stage"), r.URL.Query().Get("q"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createDeal(w http.ResponseWriter, r *http.Request) {
	var d models.Deal
	if !readBody(w, r, &d) {
		return
	}
	out, err := a.Store.CreateDeal(d)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateDeal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var d models.Deal
	if !readBody(w, r, &d) {
		return
	}
	out, err := a.Store.UpdateDeal(id, d)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteDeal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteDeal(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

func (a *API) dealStage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var body struct {
		Stage string `json:"stage"`
	}
	if !readBody(w, r, &body) {
		return
	}
	allowed := map[string]bool{"new": true, "contacted": true, "qualified": true, "proposal": true, "negotiation": true, "won": true, "lost": true}
	if !allowed[body.Stage] {
		writeErr(w, 400, "invalid stage")
		return
	}
	out, err := a.Store.UpdateDealStage(id, body.Stage)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

// ---------- activities ----------

func (a *API) listActivities(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListActivities(r.URL.Query().Get("status"), r.URL.Query().Get("contactId"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createActivity(w http.ResponseWriter, r *http.Request) {
	var act models.Activity
	if !readBody(w, r, &act) {
		return
	}
	out, err := a.Store.CreateActivity(act)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateActivity(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var act models.Activity
	if !readBody(w, r, &act) {
		return
	}
	out, err := a.Store.UpdateActivity(id, act)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteActivity(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteActivity(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

// ---------- cases ----------

func (a *API) listCases(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListCases(r.URL.Query().Get("status"))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createCase(w http.ResponseWriter, r *http.Request) {
	var k models.Case
	if !readBody(w, r, &k) {
		return
	}
	out, err := a.Store.CreateCase(k)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateCase(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var k models.Case
	if !readBody(w, r, &k) {
		return
	}
	out, err := a.Store.UpdateCase(id, k)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteCase(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteCase(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

// ---------- templates ----------

func (a *API) listTemplates(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListTemplates()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createTemplate(w http.ResponseWriter, r *http.Request) {
	var t models.Template
	if !readBody(w, r, &t) {
		return
	}
	out, err := a.Store.CreateTemplate(t)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateTemplate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var t models.Template
	if !readBody(w, r, &t) {
		return
	}
	out, err := a.Store.UpdateTemplate(id, t)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteTemplate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteTemplate(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

// ---------- automation ----------

func (a *API) listRules(w http.ResponseWriter, r *http.Request) {
	out, err := a.Store.ListRules()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) createRule(w http.ResponseWriter, r *http.Request) {
	var rule models.AutomationRule
	if !readBody(w, r, &rule) {
		return
	}
	if rule.Trigger == "" {
		writeErr(w, 400, "trigger is required")
		return
	}
	out, err := a.Store.CreateRule(rule)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, out)
}

func (a *API) updateRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	var rule models.AutomationRule
	if !readBody(w, r, &rule) {
		return
	}
	out, err := a.Store.UpdateRule(id, rule)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) deleteRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	if err := a.Store.DeleteRule(id); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 204, nil)
}

func (a *API) listAutomationLog(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	out, err := a.Store.ListAutomationLog(limit)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": out, "total": len(out)})
}

func (a *API) testRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeErr(w, 400, "invalid id")
		return
	}
	rule, err := a.Store.GetRule(id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	var body struct {
		Text      string `json:"text"`
		Chat      string `json:"chat"`
		Direction string `json:"direction"`
	}
	if !readBody(w, r, &body) {
		return
	}
	msg := models.Message{Text: body.Text, Chat: body.Chat, Direction: body.Direction}
	if msg.Direction == "" {
		msg.Direction = "in"
	}
	// risk hesapla (sadece test)
	settings := a.Store.GetSettings()
	msg.Risk = riskForTest(body.Text, settings)
	matched := automation.MatchEvent(rule, automation.Options{Trigger: rule.Trigger, Message: &msg})
	writeJSON(w, 200, map[string]any{"matched": matched, "risk": msg.Risk, "rule": rule.Name})
}

// ---------- ingest / dlp / settings / export / seed ----------

func (a *API) ingest(w http.ResponseWriter, r *http.Request) {
	if !a.tokenOK(r) {
		writeErr(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		writeErr(w, 400, "body read error")
		return
	}
	var events []models.IngestEvent
	trimmed := strings.TrimSpace(string(raw))
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal(raw, &events); err != nil {
			writeErr(w, 400, "invalid json array")
			return
		}
	} else {
		var one models.IngestEvent
		if err := json.Unmarshal(raw, &one); err != nil {
			writeErr(w, 400, "invalid json")
			return
		}
		// {events:[...]} sarmalı da kabul et
		var wrapper struct {
			Events []models.IngestEvent `json:"events"`
			models.IngestEvent
		}
		if err := json.Unmarshal(raw, &wrapper); err == nil && len(wrapper.Events) > 0 {
			events = wrapper.Events
		} else {
			events = []models.IngestEvent{one}
		}
	}
	if len(events) == 0 {
		writeErr(w, 400, "no events")
		return
	}
	if len(events) > 500 {
		events = events[:500]
	}
	results := make([]store.IngestResult, 0, len(events))
	for _, ev := range events {
		res, err := a.Store.IngestEvent(ev)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		results = append(results, res)
	}
	writeJSON(w, 200, map[string]any{"results": results, "count": len(results)})
}

func riskForTest(text string, settings models.Settings) models.Risk {
	return dlp.ScanText(text, settings.DLP)
}

func (a *API) dlpAlerts(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	msgs, total, err := a.Store.ListMessages(store.MessageFilter{Flagged: true, Limit: limit})
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": msgs, "alerts": msgs, "total": total})
}

func (a *API) getSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, a.Store.GetSettings())
}

func (a *API) putSettings(w http.ResponseWriter, r *http.Request) {
	var s models.Settings
	if !readBody(w, r, &s) {
		return
	}
	out, err := a.Store.SaveSettings(s)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (a *API) exportData(w http.ResponseWriter, r *http.Request) {
	entity := r.URL.Query().Get("entity")
	format := r.URL.Query().Get("format")
	if format == "" {
		format = "json"
	}
	var rows [][]string
	var name string
	switch entity {
	case "contacts":
		name = "contacts"
		items, _ := a.Store.ListContacts("", "")
		rows = append(rows, []string{"id", "name", "phone", "email", "company", "title", "tags", "owner", "source", "createdAt"})
		for _, c := range items {
			rows = append(rows, []string{itoa(c.ID), c.Name, c.Phone, c.Email, c.CompanyName, c.Title, strings.Join(c.Tags, ";"), c.Owner, c.Source, c.CreatedAt})
		}
	case "deals":
		name = "deals"
		items, _ := a.Store.ListDeals("", "")
		rows = append(rows, []string{"id", "title", "contact", "company", "stage", "amount", "currency", "probability", "closeDate", "createdAt"})
		for _, d := range items {
			rows = append(rows, []string{itoa(d.ID), d.Title, d.ContactName, d.CompanyName, d.Stage, ftoa(d.Amount), d.Currency, itoa(int64(d.Probability)), d.CloseDate, d.CreatedAt})
		}
	case "messages":
		name = "messages"
		items, _, _ := a.Store.ListMessages(store.MessageFilter{Limit: 500})
		rows = append(rows, []string{"id", "ts", "chat", "direction", "from", "text", "risk", "score"})
		for _, m := range items {
			rows = append(rows, []string{m.ID, m.TS, m.Chat, m.Direction, m.Sender, m.Text, m.Risk.Level, itoa(int64(m.Risk.Score))})
		}
	case "activities":
		name = "activities"
		items, _ := a.Store.ListActivities("", "")
		rows = append(rows, []string{"id", "type", "subject", "contact", "dueAt", "status", "priority", "assignee"})
		for _, x := range items {
			rows = append(rows, []string{itoa(x.ID), x.Type, x.Subject, x.ContactName, x.DueAt, x.Status, x.Priority, x.Assignee})
		}
	case "cases":
		name = "cases"
		items, _ := a.Store.ListCases("")
		rows = append(rows, []string{"id", "caseNumber", "subject", "contact", "status", "priority", "createdAt"})
		for _, k := range items {
			rows = append(rows, []string{itoa(k.ID), k.CaseNumber, k.Subject, k.ContactName, k.Status, k.Priority, k.CreatedAt})
		}
	default:
		writeErr(w, 400, "unknown entity")
		return
	}
	if format == "csv" {
		w.Header().Set("content-type", "text/csv; charset=utf-8")
		w.Header().Set("content-disposition", fmt.Sprintf(`attachment; filename="%s.csv"`, name))
		w.Header().Set("cache-control", "no-store")
		cw := csv.NewWriter(w)
		cw.WriteAll(rows)
		return
	}
	out := make([]map[string]string, 0, len(rows)-1)
	for _, row := range rows[1:] {
		m := map[string]string{}
		for i, col := range rows[0] {
			if i < len(row) {
				m[col] = row[i]
			}
		}
		out = append(out, m)
	}
	w.Header().Set("content-disposition", fmt.Sprintf(`attachment; filename="%s.json"`, name))
	writeJSON(w, 200, out)
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
func ftoa(f float64) string {
	if math.Abs(f-math.Round(f)) < 0.005 {
		return strconv.FormatInt(int64(math.Round(f)), 10)
	}
	return strconv.FormatFloat(f, 'f', 2, 64)
}
