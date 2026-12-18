// Package automation — kural motoru (tetikleyici → koşul → aksiyon).
package automation

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"tuvis/crm/internal/dlp"
	"tuvis/crm/internal/models"
	"tuvis/crm/internal/store"
)

// Engine — otomasyon motoru.
type Engine struct {
	Store  *store.Store
	Client *http.Client
}

// New — motoru oluşturur ve store kancalarını bağlar.
func New(st *store.Store) *Engine {
	e := &Engine{Store: st, Client: &http.Client{Timeout: 3 * time.Second}}
	st.AfterMessage = e.OnMessage
	st.AfterContact = e.OnContact
	st.AfterDealStage = e.OnDealStage
	return e
}

// Trigger sabitleri.
const (
	TriggerMessageIn    = "message_received"
	TriggerMessageOut   = "message_sent"
	TriggerRiskDetected = "risk_detected"
	TriggerContactNew   = "contact_created"
	TriggerDealStage    = "deal_stage_changed"
	TriggerIncident     = "incident_created"
)

// Options — kural değerlendirme seçenekleri.
type Options struct {
	Trigger  string
	Message  *models.Message
	Contact  *models.Contact
	Stage    string
	NewStage string
}

// MatchEvent — koşulların olayla eşleşip eşleşmediği (saf fonksiyon, test edilebilir).
func MatchEvent(rule models.AutomationRule, opt Options) bool {
	if !rule.Enabled || rule.Trigger != opt.Trigger {
		return false
	}
	c := rule.Conditions
	msg := opt.Message
	if c.Direction != "" {
		if msg == nil || msg.Direction != c.Direction {
			return false
		}
	}
	if c.MinRisk != "" {
		if msg == nil || dlp.LevelRank(msg.Risk.Level) < dlp.LevelRank(c.MinRisk) {
			return false
		}
	}
	if c.ChatContains != "" {
		if msg == nil || !strings.Contains(strings.ToLower(msg.Chat), strings.ToLower(c.ChatContains)) {
			return false
		}
	}
	if len(c.Keywords) > 0 {
		if msg == nil {
			return false
		}
		hay := turkishLower(msg.Text)
		any := false
		for _, kw := range c.Keywords {
			kw = strings.TrimSpace(turkishLower(kw))
			if kw != "" && strings.Contains(hay, kw) {
				any = true
				break
			}
		}
		if !any {
			return false
		}
	}
	if len(c.AllKeywords) > 0 {
		if msg == nil {
			return false
		}
		hay := turkishLower(msg.Text)
		for _, kw := range c.AllKeywords {
			kw = strings.TrimSpace(turkishLower(kw))
			if kw != "" && !strings.Contains(hay, kw) {
				return false
			}
		}
	}
	if c.ContactTag != "" {
		if opt.Contact == nil || !hasTag(opt.Contact.Tags, c.ContactTag) {
			return false
		}
	}
	if c.Stage != "" && opt.Stage != c.Stage {
		return false
	}
	if c.NewStage != "" && opt.NewStage != c.NewStage {
		return false
	}
	return true
}

func hasTag(tags []string, tag string) bool {
	for _, t := range tags {
		if strings.EqualFold(t, tag) {
			return true
		}
	}
	return false
}

func turkishLower(s string) string {
	s = strings.ReplaceAll(s, "İ", "i")
	s = strings.ReplaceAll(s, "I", "ı")
	return strings.ToLower(s)
}

func (e *Engine) contactFor(msg *models.Message) *models.Contact {
	if msg == nil || msg.ContactID == nil {
		return nil
	}
	if c, err := e.Store.GetContact(*msg.ContactID); err == nil {
		return &c
	}
	return nil
}

// run — bir tetikleyici için tüm kuralları değerlendirip aksiyonları uygular.
func (e *Engine) run(opt Options) {
	rules, err := e.Store.ListRules()
	if err != nil {
		return
	}
	if opt.Contact == nil {
		opt.Contact = e.contactFor(opt.Message)
	}
	for _, rule := range rules {
		if !MatchEvent(rule, opt) {
			continue
		}
		var results []string
		status := "ok"
		for _, act := range rule.Actions {
			res := e.apply(act, opt)
			results = append(results, fmt.Sprintf("%s: %s", act.Type, res))
			if strings.HasPrefix(res, "error") {
				status = "error"
			}
		}
		e.Store.BumpRuleRun(rule.ID)
		actionsJSON, _ := json.Marshal(results)
		msgID := ""
		if opt.Message != nil {
			msgID = opt.Message.ID
		}
		e.Store.AddAutomationLog(models.AutomationLog{
			RuleID: rule.ID, RuleName: rule.Name, Trigger: opt.Trigger,
			MessageID: msgID, Actions: string(actionsJSON), Status: status,
		})
	}
}

func (e *Engine) apply(act models.Action, opt Options) string {
	msg := opt.Message
	var contactID *int64
	if opt.Contact != nil {
		v := opt.Contact.ID
		contactID = &v
	}
	if contactID == nil && msg != nil {
		contactID = msg.ContactID
	}

	switch act.Type {
	case "add_tag":
		tag := strings.TrimSpace(act.Value)
		if tag == "" || contactID == nil {
			return "skipped (no contact/tag)"
		}
		if err := e.Store.AddContactTag(*contactID, tag); err != nil {
			return "error: " + err.Error()
		}
		return "tag=" + tag
	case "set_contact_owner":
		if contactID == nil || strings.TrimSpace(act.Value) == "" {
			return "skipped"
		}
		c, err := e.Store.GetContact(*contactID)
		if err != nil {
			return "error: " + err.Error()
		}
		c.Owner = act.Value
		if _, err := e.Store.UpdateContact(c.ID, c); err != nil {
			return "error: " + err.Error()
		}
		return "owner=" + act.Value
	case "create_task":
		subject := strings.TrimSpace(act.Subject)
		if subject == "" {
			subject = "Takip görevi"
		}
		due := ""
		if act.DueHours > 0 {
			due = time.Now().Add(time.Duration(act.DueHours) * time.Hour).UTC().Format(time.RFC3339)
		}
		notes := act.Notes
		if notes == "" && msg != nil {
			notes = "Otomasyon: " + truncate(msg.Text, 240)
		}
		a, err := e.Store.CreateActivity(models.Activity{
			Type: "task", Subject: subject, Notes: notes, ContactID: contactID,
			DueAt: due, Priority: orDefault(act.Priority, "medium"), Assignee: act.Assignee, Status: "open",
		})
		if err != nil {
			return "error: " + err.Error()
		}
		return fmt.Sprintf("task#%d", a.ID)
	case "create_case":
		subject := strings.TrimSpace(act.Subject)
		if subject == "" {
			subject = "Otomasyon vakası"
		}
		k, err := e.Store.CreateCase(models.Case{
			Subject: subject, Description: act.Notes, ContactID: contactID,
			Priority: orDefault(act.Priority, "medium"), Status: "open",
		})
		if err != nil {
			return "error: " + err.Error()
		}
		return fmt.Sprintf("case#%d", k.ID)
	case "move_deal_stage":
		stage := strings.TrimSpace(act.Stage)
		if stage == "" || contactID == nil {
			return "skipped (no contact/stage)"
		}
		deals, err := e.Store.ListDeals("", "")
		if err != nil {
			return "error: " + err.Error()
		}
		for _, d := range deals {
			if d.ContactID != nil && *d.ContactID == *contactID && d.Stage != "won" && d.Stage != "lost" {
				if _, err := e.Store.UpdateDealStage(d.ID, stage); err != nil {
					return "error: " + err.Error()
				}
				return fmt.Sprintf("deal#%d→%s", d.ID, stage)
			}
		}
		// Açık fırsat yoksa yeni oluştur.
		d, err := e.Store.CreateDeal(models.Deal{Title: "Otomatik fırsat · " + orDefault(act.Subject, "Yeni"), ContactID: contactID, Stage: stage, Amount: act.Amount})
		if err != nil {
			return "error: " + err.Error()
		}
		return fmt.Sprintf("deal#%d→%s (new)", d.ID, stage)
	case "create_incident":
		sev := orDefault(act.Priority, "medium")
		if sev == "urgent" {
			sev = "critical"
		}
		in := models.Incident{
			Title: orDefault(act.Subject, "Otomasyon olayı"), Description: act.Notes,
			Kind: "automation", Severity: sev, Status: "open", Priority: orDefault(act.Priority, "medium"),
			Assignee: act.Assignee, ContactID: contactID,
		}
		if msg != nil {
			in.MessageID = msg.ID
			in.Chat = msg.Chat
			in.Channel = msg.Channel
		}
		if in.Description == "" && msg != nil {
			in.Description = "Otomasyon: " + truncate(msg.Text, 200)
		}
		inc, err := e.Store.CreateIncident(in)
		if err != nil {
			return "error: " + err.Error()
		}
		return fmt.Sprintf("incident#%d", inc.ID)
	case "webhook":
		if err := e.postWebhook(act, opt); err != nil {
			return "error: " + err.Error()
		}
		return "posted"
	case "assign_deal_stage":
		return "skipped (use move_deal_stage)"
	default:
		return "unknown action"
	}
}

func orDefault(v, def string) string {
	if strings.TrimSpace(v) == "" {
		return def
	}
	return v
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// postWebhook — yalnızca loopback'e (veya ayarlardaki allowlist'e) POST atar.
func (e *Engine) postWebhook(act models.Action, opt Options) error {
	u, err := url.Parse(act.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return fmt.Errorf("invalid url")
	}
	host := strings.ToLower(u.Hostname())
	allowed := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if !allowed {
		settings := e.Store.GetSettings()
		for _, h := range settings.WebhookAllowlist {
			if strings.EqualFold(h, host) {
				allowed = true
				break
			}
		}
	}
	if !allowed {
		return fmt.Errorf("host not allowed: %s", host)
	}
	payload := map[string]any{"event": opt.Trigger, "sentAt": time.Now().UTC().Format(time.RFC3339)}
	if opt.Message != nil {
		payload["message"] = map[string]any{"id": opt.Message.ID, "chat": opt.Message.Chat, "direction": opt.Message.Direction, "text": opt.Message.Text, "risk": opt.Message.Risk.Level, "ts": opt.Message.TS}
	}
	if opt.Contact != nil {
		payload["contact"] = map[string]any{"id": opt.Contact.ID, "name": opt.Contact.Name, "phone": opt.Contact.Phone, "email": opt.Contact.Email}
	}
	if opt.Stage != "" || opt.NewStage != "" {
		payload["stage"] = map[string]any{"from": opt.Stage, "to": opt.NewStage}
	}
	body, _ := json.Marshal(payload)
	req, err := http.NewRequest(http.MethodPost, act.URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := e.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("webhook status %d", resp.StatusCode)
	}
	return nil
}

// OnMessage — mesaj kancası.
func (e *Engine) OnMessage(msg models.Message) {
	if msg.Direction == "in" {
		e.run(Options{Trigger: TriggerMessageIn, Message: &msg})
	} else {
		e.run(Options{Trigger: TriggerMessageOut, Message: &msg})
	}
	if msg.Risk.Level != "none" {
		e.run(Options{Trigger: TriggerRiskDetected, Message: &msg})
	}
}

// OnContact — yeni kişi kancası.
func (e *Engine) OnContact(c models.Contact) {
	e.run(Options{Trigger: TriggerContactNew, Contact: &c})
}

// OnDealStage — fırsat aşama değişimi kancası.
func (e *Engine) OnDealStage(d models.Deal, from, to string) {
	e.run(Options{Trigger: TriggerDealStage, Stage: from, NewStage: to, Contact: e.contactPtr(d.ContactID)})
}

func (e *Engine) contactPtr(id *int64) *models.Contact {
	if id == nil {
		return nil
	}
	if c, err := e.Store.GetContact(*id); err == nil {
		return &c
	}
	return nil
}

// RunForMessage — API'den kural testi için (mesajı normal akış dışında değerlendir).
func (e *Engine) RunForMessage(msg models.Message) {
	e.OnMessage(msg)
}
