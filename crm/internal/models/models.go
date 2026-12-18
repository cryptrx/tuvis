// Package models — CRM veri tipleri (JSON sözleşmesi).
package models

// Contact — kişi / lead.
type Contact struct {
	ID          int64    `json:"id"`
	Name        string   `json:"name"`
	Phone       string   `json:"phone"`
	PhoneNorm   string   `json:"phoneNorm"`
	Email       string   `json:"email"`
	CompanyID   *int64   `json:"companyId,omitempty"`
	CompanyName string   `json:"companyName,omitempty"`
	Title       string   `json:"title"`
	Tags        []string `json:"tags"`
	Owner       string   `json:"owner"`
	Notes       string   `json:"notes"`
	Source      string   `json:"source"`
	Score       int      `json:"score"`
	CreatedAt   string   `json:"createdAt"`
	UpdatedAt   string   `json:"updatedAt"`
}

// Company — şirket / hesap.
type Company struct {
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	Domain    string  `json:"domain"`
	Industry  string  `json:"industry"`
	Phone     string  `json:"phone"`
	Website   string  `json:"website"`
	Notes     string  `json:"notes"`
	Contacts  int     `json:"contacts"`
	OpenDeals float64 `json:"openDealsValue"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

// Conversation — WhatsApp sohbeti.
type Conversation struct {
	ID            int64  `json:"id"`
	Chat          string `json:"chat"`
	ContactID     *int64 `json:"contactId,omitempty"`
	ContactName   string `json:"contactName,omitempty"`
	LastMessageAt string `json:"lastMessageAt"`
	LastText      string `json:"lastText"`
	MessageCount  int    `json:"messageCount"`
	FlaggedCount  int    `json:"flaggedCount"`
	Unread        int    `json:"unread"`
	CreatedAt     string `json:"createdAt"`
}

// Finding — DLP bulgusu (ham değer içermez).
type Finding struct {
	Type     string   `json:"type"`
	Severity string   `json:"severity"`
	Count    int      `json:"count"`
	Reasons  []string `json:"reasons,omitempty"`
}

// Risk — DLP risk sonucu.
type Risk struct {
	Level    string    `json:"level"`
	Score    int       `json:"score"`
	Findings []Finding `json:"findings"`
}

// Message — yakalanan mesaj.
type Message struct {
	ID           string   `json:"id"`
	Conversation int64    `json:"conversationId"`
	Chat         string   `json:"chat"`
	ContactID    *int64   `json:"contactId,omitempty"`
	ContactName  string   `json:"contactName,omitempty"`
	Direction    string   `json:"direction"`
	Sender       string   `json:"from"`
	Text         string   `json:"text"`
	TS           string   `json:"ts"`
	Source       string   `json:"source"`
	SHA256       string   `json:"sha256"`
	Risk         Risk     `json:"risk"`
	Tags         []string `json:"tags"`
	CreatedAt    string   `json:"createdAt"`
}

// Deal — fırsat / satış fırsatı.
type Deal struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	ContactID   *int64  `json:"contactId,omitempty"`
	ContactName string  `json:"contactName,omitempty"`
	CompanyID   *int64  `json:"companyId,omitempty"`
	CompanyName string  `json:"companyName,omitempty"`
	Stage       string  `json:"stage"`
	Amount      float64 `json:"amount"`
	Currency    string  `json:"currency"`
	Probability int     `json:"probability"`
	CloseDate   string  `json:"closeDate"`
	Notes       string  `json:"notes"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

// Activity — görev / etkinlik.
type Activity struct {
	ID          int64  `json:"id"`
	Type        string `json:"type"` // task, call, meeting, note, email
	Subject     string `json:"subject"`
	Notes       string `json:"notes"`
	ContactID   *int64 `json:"contactId,omitempty"`
	ContactName string `json:"contactName,omitempty"`
	DealID      *int64 `json:"dealId,omitempty"`
	DueAt       string `json:"dueAt"`
	Status      string `json:"status"` // open, done, cancelled
	Priority    string `json:"priority"`
	Assignee    string `json:"assignee"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

// Case — destek / müşteri vakası.
type Case struct {
	ID          int64  `json:"id"`
	Subject     string `json:"subject"`
	Description string `json:"description"`
	ContactID   *int64 `json:"contactId,omitempty"`
	ContactName string `json:"contactName,omitempty"`
	Status      string `json:"status"`   // open, pending, closed
	Priority    string `json:"priority"` // low, medium, high, urgent
	CaseNumber  string `json:"caseNumber"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

// Template — dinamik mesaj şablonu.
type Template struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Category  string `json:"category"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

// AutomationRule — otomasyon kuralı.
type AutomationRule struct {
	ID         int64    `json:"id"`
	Name       string   `json:"name"`
	Enabled    bool     `json:"enabled"`
	Trigger    string   `json:"trigger"`
	Conditions RuleCond `json:"conditions"`
	Actions    []Action `json:"actions"`
	RunCount   int      `json:"runCount"`
	LastRunAt  string   `json:"lastRunAt"`
	CreatedAt  string   `json:"createdAt"`
	UpdatedAt  string   `json:"updatedAt"`
}

// RuleCond — kural koşulları.
type RuleCond struct {
	Keywords     []string `json:"keywords,omitempty"`
	AllKeywords  []string `json:"allKeywords,omitempty"`
	Direction    string   `json:"direction,omitempty"`
	MinRisk      string   `json:"minRisk,omitempty"`
	ChatContains string   `json:"chatContains,omitempty"`
	ContactTag   string   `json:"contactTag,omitempty"`
	Stage        string   `json:"stage,omitempty"`
	NewStage     string   `json:"newStage,omitempty"`
}

// Action — kural aksiyonu.
type Action struct {
	Type     string  `json:"type"`
	Value    string  `json:"value,omitempty"`
	Subject  string  `json:"subject,omitempty"`
	Notes    string  `json:"notes,omitempty"`
	DueHours int     `json:"dueHours,omitempty"`
	Priority string  `json:"priority,omitempty"`
	Stage    string  `json:"stage,omitempty"`
	URL      string  `json:"url,omitempty"`
	Assignee string  `json:"assignee,omitempty"`
	Amount   float64 `json:"amount,omitempty"`
}

// AutomationLog — kural çalıştırma kaydı.
type AutomationLog struct {
	ID        int64  `json:"id"`
	RuleID    int64  `json:"ruleId"`
	RuleName  string `json:"ruleName"`
	Trigger   string `json:"trigger"`
	MessageID string `json:"messageId"`
	Actions   string `json:"actions"`
	Status    string `json:"status"`
	TS        string `json:"ts"`
}

// DLPSettings — DLP ayarları.
type DLPSettings struct {
	Enabled  bool     `json:"enabled"`
	Mode     string   `json:"mode"`
	Keywords []string `json:"keywords"`
	Profiles []string `json:"profiles,omitempty"`
}

// Settings — CRM ayarları.
type Settings struct {
	DLP              DLPSettings `json:"dlp"`
	Owner            string      `json:"owner"`
	Currency         string      `json:"currency"`
	WebhookAllowlist []string    `json:"webhookAllowlist,omitempty"`
	Company          string      `json:"company"`
}

// IngestEvent — relay'den gelen olay.
type IngestEvent struct {
	ID        string `json:"id"`
	TS        string `json:"ts"`
	Chat      string `json:"chat"`
	From      string `json:"from"`
	Direction string `json:"direction"`
	Text      string `json:"text"`
	Source    string `json:"source"`
	SHA256    string `json:"sha256"`
}
