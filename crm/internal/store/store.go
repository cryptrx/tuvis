// Package store — SQLite kalıcı katman (modernc.org/sqlite, CGO'suz).
package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"tuvis/crm/internal/dlp"
	"tuvis/crm/internal/models"
)

// ErrNotFound — kayıt yok.
var ErrNotFound = errors.New("not found")

// Store — veritabanı sarmalayıcısı.
type Store struct {
	db *sql.DB
	// AfterMessage — yeni mesaj yazıldıktan sonra çağrılır (otomasyon kancası).
	AfterMessage func(msg models.Message)
	// AfterContact — yeni kişi oluşturulduğunda çağrılır.
	AfterContact func(c models.Contact)
	// AfterDealStage — fırsat aşaması değiştiğinde çağrılır.
	AfterDealStage func(deal models.Deal, from, to string)
}

func now() string { return time.Now().UTC().Format(time.RFC3339) }

// Open — veritabanını açar ve şemayı hazırlar.
func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

// Close — bağlantıyı kapatır.
func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate() error {
	_, err := s.db.Exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, domain TEXT DEFAULT '', industry TEXT DEFAULT '',
  phone TEXT DEFAULT '', website TEXT DEFAULT '', notes TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, phone TEXT DEFAULT '', phone_norm TEXT DEFAULT '',
  email TEXT DEFAULT '', company_id INTEGER, title TEXT DEFAULT '',
  tags TEXT DEFAULT '[]', owner TEXT DEFAULT '', notes TEXT DEFAULT '',
  source TEXT DEFAULT 'manual', score INTEGER DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'whatsapp', contact_id INTEGER,
  last_message_at TEXT DEFAULT '', last_text TEXT DEFAULT '',
  message_count INTEGER DEFAULT 0, flagged_count INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(channel, chat)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conversation_id INTEGER NOT NULL, chat TEXT DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'whatsapp',
  contact_id INTEGER, direction TEXT DEFAULT 'in', sender TEXT DEFAULT '',
  text TEXT NOT NULL, ts TEXT DEFAULT '', source TEXT DEFAULT '',
  sha256 TEXT DEFAULT '', risk_level TEXT DEFAULT 'none', risk_score INTEGER DEFAULT 0,
  risk_findings TEXT DEFAULT '[]', tags TEXT DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(ts);
CREATE INDEX IF NOT EXISTS idx_messages_risk ON messages(risk_level);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, contact_id INTEGER, company_id INTEGER,
  stage TEXT DEFAULT 'new', amount REAL DEFAULT 0, currency TEXT DEFAULT 'TRY',
  probability INTEGER DEFAULT 20, close_date TEXT DEFAULT '', notes TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT DEFAULT 'task', subject TEXT NOT NULL, notes TEXT DEFAULT '',
  contact_id INTEGER, deal_id INTEGER, due_at TEXT DEFAULT '',
  status TEXT DEFAULT 'open', priority TEXT DEFAULT 'medium',
  assignee TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL, description TEXT DEFAULT '', contact_id INTEGER,
  status TEXT DEFAULT 'open', priority TEXT DEFAULT 'medium',
  case_number TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, category TEXT DEFAULT '', body TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS automation_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, enabled INTEGER DEFAULT 1, trigger TEXT NOT NULL,
  conditions TEXT DEFAULT '{}', actions TEXT DEFAULT '[]',
  run_count INTEGER DEFAULT 0, last_run_at TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS automation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER, rule_name TEXT DEFAULT '', trigger TEXT DEFAULT '',
  message_id TEXT DEFAULT '', actions TEXT DEFAULT '[]', status TEXT DEFAULT 'ok', ts TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, description TEXT DEFAULT '', kind TEXT DEFAULT 'dlp',
  severity TEXT DEFAULT 'medium', status TEXT DEFAULT 'open', priority TEXT DEFAULT 'medium',
  assignee TEXT DEFAULT '', message_id TEXT DEFAULT '', contact_id INTEGER,
  chat TEXT DEFAULT '', channel TEXT DEFAULT 'whatsapp', rule_id INTEGER,
  resolution TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  resolved_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
CREATE INDEX IF NOT EXISTS idx_incidents_channel ON incidents(channel);
`)
	if err != nil {
		return err
	}
	return s.migrateAdditions()
}

func (s *Store) hasColumn(table, col string) bool {
	rows, err := s.db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var cid, notnull, pk int
		var name, typ string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err == nil && name == col {
			return true
		}
	}
	return false
}

// migrateAdditions — eski veritabanları için channel kolonları + sohbet tekillik anahtarı.
func (s *Store) migrateAdditions() error {
	var sqlText string
	s.db.QueryRow(`SELECT sql FROM sqlite_master WHERE type='table' AND name='conversations'`).Scan(&sqlText)
	if strings.Contains(sqlText, "chat TEXT NOT NULL UNIQUE") {
		if _, err := s.db.Exec(`
CREATE TABLE conversations_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'whatsapp', contact_id INTEGER,
  last_message_at TEXT DEFAULT '', last_text TEXT DEFAULT '',
  message_count INTEGER DEFAULT 0, flagged_count INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(channel, chat)
);
INSERT INTO conversations_new(id, chat, channel, contact_id, last_message_at, last_text, message_count, flagged_count, unread, created_at)
  SELECT id, chat, 'whatsapp', contact_id, last_message_at, last_text, message_count, flagged_count, unread, created_at FROM conversations;
DROP TABLE conversations;
ALTER TABLE conversations_new RENAME TO conversations;`); err != nil {
			return err
		}
	} else if !s.hasColumn("conversations", "channel") {
		if _, err := s.db.Exec(`ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'`); err != nil {
			return err
		}
	}
	if !s.hasColumn("messages", "channel") {
		if _, err := s.db.Exec(`ALTER TABLE messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'`); err != nil {
			return err
		}
	}
	s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel)`)
	s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_conversations_channel ON conversations(channel)`)
	return nil
}

// ---------- Settings ----------

// GetSettings — ayarları okur; yoksa varsayılan döner.
func (s *Store) GetSettings() models.Settings {
	def := models.Settings{
		DLP:              models.DLPSettings{Enabled: true, Mode: "monitor", Keywords: []string{}},
		URLPolicy:        models.URLPolicy{Enabled: false, Action: "flag"},
		AutoIncidentRisk: "medium",
		Currency:         "TRY",
		Company:          "Tuvis Lab CRM",
	}
	var raw string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE key='main'`).Scan(&raw); err != nil {
		return def
	}
	var out models.Settings
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return def
	}
	out.DLP = dlp.NormalizeRules(&out.DLP)
	if out.Currency == "" {
		out.Currency = "TRY"
	}
	return normalizeSettings(out)
}

func normalizeSettings(in models.Settings) models.Settings {
	in.DLP = dlp.NormalizeRules(&in.DLP)
	if in.URLPolicy.Action != "flag" && in.URLPolicy.Action != "quarantine" {
		in.URLPolicy.Action = "flag"
	}
	if in.URLPolicy.Blocklist == nil {
		in.URLPolicy.Blocklist = []string{}
	}
	if in.URLPolicy.Allowlist == nil {
		in.URLPolicy.Allowlist = []string{}
	}
	switch in.AutoIncidentRisk {
	case "none", "low", "medium", "high":
	default:
		in.AutoIncidentRisk = "medium"
	}
	if in.Currency == "" {
		in.Currency = "TRY"
	}
	return in
}

// SaveSettings — ayarları yazar.
func (s *Store) SaveSettings(in models.Settings) (models.Settings, error) {
	in = normalizeSettings(in)
	b, _ := json.Marshal(in)
	_, err := s.db.Exec(`INSERT INTO settings(key,value) VALUES('main',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(b))
	return in, err
}

// ---------- Contacts ----------

func normPhone(p string) string {
	var b strings.Builder
	for _, r := range p {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	d := b.String()
	if strings.HasPrefix(d, "90") && len(d) >= 12 {
		return d[len(d)-10:]
	}
	if strings.HasPrefix(d, "0") && len(d) >= 11 {
		return d[1:]
	}
	if len(d) > 10 {
		return d[len(d)-10:]
	}
	return d
}

// NormalizePhone — dışa açık telefon normalizasyonu.
func NormalizePhone(p string) string { return normPhone(p) }

func scanContact(sc interface{ Scan(...any) error }) (models.Contact, error) {
	var c models.Contact
	var tags string
	var companyID sql.NullInt64
	var cname sql.NullString
	err := sc.Scan(&c.ID, &c.Name, &c.Phone, &c.PhoneNorm, &c.Email, &companyID, &cname, &c.Title, &tags, &c.Owner, &c.Notes, &c.Source, &c.Score, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return c, err
	}
	if companyID.Valid {
		c.CompanyID = &companyID.Int64
	}
	c.CompanyName = cname.String
	json.Unmarshal([]byte(tags), &c.Tags)
	if c.Tags == nil {
		c.Tags = []string{}
	}
	return c, nil
}

const contactSelect = `SELECT c.id, c.name, c.phone, c.phone_norm, c.email, c.company_id,
  COALESCE(co.name,''), c.title, c.tags, c.owner, c.notes, c.source, c.score, c.created_at, c.updated_at
  FROM contacts c LEFT JOIN companies co ON co.id = c.company_id`

// ListContacts — arama / etiket filtresiyle kişiler.
func (s *Store) ListContacts(q, tag string) ([]models.Contact, error) {
	rows, err := s.db.Query(contactSelect + ` ORDER BY c.updated_at DESC LIMIT 1000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Contact{}
	qLower := strings.ToLower(strings.TrimSpace(q))
	for rows.Next() {
		c, err := scanContact(rows)
		if err != nil {
			return nil, err
		}
		if qLower != "" {
			hay := strings.ToLower(c.Name + " " + c.Phone + " " + c.Email + " " + c.CompanyName + " " + c.Notes)
			if !strings.Contains(hay, qLower) {
				continue
			}
		}
		if tag != "" && !hasTag(c.Tags, tag) {
			continue
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func hasTag(tags []string, tag string) bool {
	for _, t := range tags {
		if strings.EqualFold(t, tag) {
			return true
		}
	}
	return false
}

// GetContact — tek kişi.
func (s *Store) GetContact(id int64) (models.Contact, error) {
	c, err := scanContact(s.db.QueryRow(contactSelect+` WHERE c.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

// FindContactByPhone — normalize telefonla eşleşen ilk kişi.
func (s *Store) FindContactByPhone(phone string) (models.Contact, bool) {
	n := normPhone(phone)
	if len(n) < 7 {
		return models.Contact{}, false
	}
	c, err := scanContact(s.db.QueryRow(contactSelect+` WHERE c.phone_norm=? LIMIT 1`, n))
	if err != nil {
		return models.Contact{}, false
	}
	return c, true
}

// FindContactByName — isimle (büyük/küçük harf duyarsız) eşleşen kişi.
func (s *Store) FindContactByName(name string) (models.Contact, bool) {
	name = strings.TrimSpace(name)
	if name == "" {
		return models.Contact{}, false
	}
	c, err := scanContact(s.db.QueryRow(contactSelect+` WHERE lower(c.name)=lower(?) LIMIT 1`, name))
	if err != nil {
		return models.Contact{}, false
	}
	return c, true
}

// CreateContact — kişi ekler.
func (s *Store) CreateContact(c models.Contact) (models.Contact, error) {
	if strings.TrimSpace(c.Name) == "" {
		return c, errors.New("name is required")
	}
	if c.Tags == nil {
		c.Tags = []string{}
	}
	if c.PhoneNorm == "" {
		c.PhoneNorm = normPhone(c.Phone)
	}
	if c.Source == "" {
		c.Source = "manual"
	}
	tags, _ := json.Marshal(c.Tags)
	t := now()
	res, err := s.db.Exec(`INSERT INTO contacts(name,phone,phone_norm,email,company_id,title,tags,owner,notes,source,score,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		strings.TrimSpace(c.Name), c.Phone, c.PhoneNorm, c.Email, nullID(c.CompanyID), c.Title, string(tags), c.Owner, c.Notes, c.Source, c.Score, t, t)
	if err != nil {
		return c, err
	}
	id, _ := res.LastInsertId()
	out, err := s.GetContact(id)
	if err == nil && s.AfterContact != nil {
		s.AfterContact(out)
	}
	return out, err
}

// UpdateContact — kişi günceller.
func (s *Store) UpdateContact(id int64, c models.Contact) (models.Contact, error) {
	old, err := s.GetContact(id)
	if err != nil {
		return c, err
	}
	if c.Name == "" {
		c.Name = old.Name
	}
	if c.CompanyID == nil {
		c.CompanyID = old.CompanyID
	}
	if c.Phone == "" {
		c.Phone = old.Phone
	}
	c.PhoneNorm = normPhone(c.Phone)
	if c.Tags == nil {
		c.Tags = old.Tags
	}
	if c.Source == "" {
		c.Source = old.Source
	}
	tags, _ := json.Marshal(c.Tags)
	_, err = s.db.Exec(`UPDATE contacts SET name=?, phone=?, phone_norm=?, email=?, company_id=?, title=?, tags=?, owner=?, notes=?, source=?, score=?, updated_at=? WHERE id=?`,
		c.Name, c.Phone, c.PhoneNorm, c.Email, nullID(c.CompanyID), c.Title, string(tags), c.Owner, c.Notes, c.Source, c.Score, now(), id)
	if err != nil {
		return c, err
	}
	return s.GetContact(id)
}

// DeleteContact — kişiyi siler; ilişkili kayıtların bağlantısını koparır.
func (s *Store) DeleteContact(id int64) error {
	if _, err := s.GetContact(id); err != nil {
		return err
	}
	s.db.Exec(`UPDATE conversations SET contact_id=NULL WHERE contact_id=?`, id)
	s.db.Exec(`UPDATE messages SET contact_id=NULL WHERE contact_id=?`, id)
	s.db.Exec(`UPDATE deals SET contact_id=NULL WHERE contact_id=?`, id)
	s.db.Exec(`UPDATE activities SET contact_id=NULL WHERE contact_id=?`, id)
	s.db.Exec(`UPDATE cases SET contact_id=NULL WHERE contact_id=?`, id)
	_, err := s.db.Exec(`DELETE FROM contacts WHERE id=?`, id)
	return err
}

func nullID(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

// ---------- Companies ----------

const companySelect = `SELECT co.id, co.name, co.domain, co.industry, co.phone, co.website, co.notes,
  (SELECT COUNT(*) FROM contacts c WHERE c.company_id = co.id),
  (SELECT COALESCE(SUM(amount),0) FROM deals d WHERE d.company_id = co.id AND d.stage NOT IN ('won','lost')),
  co.created_at, co.updated_at FROM companies co`

func scanCompany(sc interface{ Scan(...any) error }) (models.Company, error) {
	var c models.Company
	err := sc.Scan(&c.ID, &c.Name, &c.Domain, &c.Industry, &c.Phone, &c.Website, &c.Notes, &c.Contacts, &c.OpenDeals, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

// ListCompanies — şirketler.
func (s *Store) ListCompanies(q string) ([]models.Company, error) {
	rows, err := s.db.Query(companySelect + ` ORDER BY co.name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Company{}
	ql := strings.ToLower(strings.TrimSpace(q))
	for rows.Next() {
		c, err := scanCompany(rows)
		if err != nil {
			return nil, err
		}
		if ql != "" && !strings.Contains(strings.ToLower(c.Name+" "+c.Domain+" "+c.Industry), ql) {
			continue
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// GetCompany — tek şirket.
func (s *Store) GetCompany(id int64) (models.Company, error) {
	c, err := scanCompany(s.db.QueryRow(companySelect+` WHERE co.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

// CreateCompany — şirket ekler.
func (s *Store) CreateCompany(c models.Company) (models.Company, error) {
	if strings.TrimSpace(c.Name) == "" {
		return c, errors.New("name is required")
	}
	t := now()
	res, err := s.db.Exec(`INSERT INTO companies(name,domain,industry,phone,website,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
		c.Name, c.Domain, c.Industry, c.Phone, c.Website, c.Notes, t, t)
	if err != nil {
		return c, err
	}
	id, _ := res.LastInsertId()
	return s.GetCompany(id)
}

// UpdateCompany — şirket günceller.
func (s *Store) UpdateCompany(id int64, c models.Company) (models.Company, error) {
	if _, err := s.GetCompany(id); err != nil {
		return c, err
	}
	_, err := s.db.Exec(`UPDATE companies SET name=?, domain=?, industry=?, phone=?, website=?, notes=?, updated_at=? WHERE id=?`,
		c.Name, c.Domain, c.Industry, c.Phone, c.Website, c.Notes, now(), id)
	if err != nil {
		return c, err
	}
	return s.GetCompany(id)
}

// DeleteCompany — şirket siler.
func (s *Store) DeleteCompany(id int64) error {
	s.db.Exec(`UPDATE contacts SET company_id=NULL WHERE company_id=?`, id)
	s.db.Exec(`UPDATE deals SET company_id=NULL WHERE company_id=?`, id)
	_, err := s.db.Exec(`DELETE FROM companies WHERE id=?`, id)
	return err
}

// ---------- Conversations & Messages ----------

// ListConversations — sohbetler (tüm kanallar).
func (s *Store) ListConversations(q string) ([]models.Conversation, error) {
	return s.ListConversationsByChannel("", q)
}

// ListConversationsByChannel — kanal filtresiyle sohbetler.
func (s *Store) ListConversationsByChannel(channel, q string) ([]models.Conversation, error) {
	rows, err := s.db.Query(`SELECT v.id, v.chat, v.channel, v.contact_id, COALESCE(c.name,''), v.last_message_at, v.last_text, v.message_count, v.flagged_count, v.unread, v.created_at
		FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id ORDER BY v.last_message_at DESC LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Conversation{}
	ql := strings.ToLower(strings.TrimSpace(q))
	for rows.Next() {
		var v models.Conversation
		var cid sql.NullInt64
		if err := rows.Scan(&v.ID, &v.Chat, &v.Channel, &cid, &v.ContactName, &v.LastMessageAt, &v.LastText, &v.MessageCount, &v.FlaggedCount, &v.Unread, &v.CreatedAt); err != nil {
			return nil, err
		}
		if cid.Valid {
			v.ContactID = &cid.Int64
		}
		if channel != "" && v.Channel != channel {
			continue
		}
		if ql != "" && !strings.Contains(strings.ToLower(v.Chat+" "+v.ContactName+" "+v.LastText), ql) {
			continue
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// GetConversation — tek sohbet.
func (s *Store) GetConversation(id int64) (models.Conversation, error) {
	var v models.Conversation
	var cid sql.NullInt64
	err := s.db.QueryRow(`SELECT v.id, v.chat, v.channel, v.contact_id, COALESCE(c.name,''), v.last_message_at, v.last_text, v.message_count, v.flagged_count, v.unread, v.created_at
		FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id WHERE v.id=?`, id).
		Scan(&v.ID, &v.Chat, &v.Channel, &cid, &v.ContactName, &v.LastMessageAt, &v.LastText, &v.MessageCount, &v.FlaggedCount, &v.Unread, &v.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return v, ErrNotFound
	}
	if cid.Valid {
		v.ContactID = &cid.Int64
	}
	return v, err
}

// AssignConversation — sohbeti kişiye bağlar (contactID=0 → ayırır).
func (s *Store) AssignConversation(id, contactID int64) error {
	if contactID == 0 {
		if _, err := s.db.Exec(`UPDATE conversations SET contact_id=NULL WHERE id=?`, id); err != nil {
			return err
		}
		_, err := s.db.Exec(`UPDATE messages SET contact_id=NULL WHERE conversation_id=?`, id)
		return err
	}
	if _, err := s.GetContact(contactID); err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE conversations SET contact_id=? WHERE id=?`, contactID, id); err != nil {
		return err
	}
	_, err := s.db.Exec(`UPDATE messages SET contact_id=? WHERE conversation_id=?`, contactID, id)
	return err
}

// MarkConversationRead — okundu işaretler.
func (s *Store) MarkConversationRead(id int64) error {
	_, err := s.db.Exec(`UPDATE conversations SET unread=0 WHERE id=?`, id)
	return err
}

func scanMessage(sc interface{ Scan(...any) error }) (models.Message, error) {
	var m models.Message
	var cid sql.NullInt64
	var findings, tags string
	err := sc.Scan(&m.ID, &m.Conversation, &m.Chat, &m.Channel, &cid, &m.Direction, &m.Sender, &m.Text, &m.TS, &m.Source, &m.SHA256, &m.Risk.Level, &m.Risk.Score, &findings, &tags, &m.CreatedAt)
	if err != nil {
		return m, err
	}
	if cid.Valid {
		m.ContactID = &cid.Int64
	}
	json.Unmarshal([]byte(findings), &m.Risk.Findings)
	if m.Risk.Findings == nil {
		m.Risk.Findings = []models.Finding{}
	}
	json.Unmarshal([]byte(tags), &m.Tags)
	if m.Tags == nil {
		m.Tags = []string{}
	}
	return m, nil
}

const messageSelect = `SELECT m.id, m.conversation_id, m.chat, m.channel, m.contact_id, m.direction, m.sender, m.text, m.ts, m.source, m.sha256, m.risk_level, m.risk_score, m.risk_findings, m.tags, m.created_at FROM messages m`

// MessageFilter — mesaj listesi filtresi.
type MessageFilter struct {
	Q         string
	Chat      string
	Channel   string
	Direction string
	Risk      string
	Flagged   bool
	Limit     int
	Offset    int
	After     string
}

// ListMessages — filtreli mesaj listesi (en yeni önce).
func (s *Store) ListMessages(f MessageFilter) ([]models.Message, int, error) {
	if f.Limit <= 0 || f.Limit > 500 {
		f.Limit = 100
	}
	where := []string{"1=1"}
	args := []any{}
	if f.Direction == "in" || f.Direction == "out" {
		where = append(where, "m.direction=?")
		args = append(args, f.Direction)
	}
	if f.Risk != "" {
		where = append(where, "m.risk_level=?")
		args = append(args, f.Risk)
	}
	if f.Flagged {
		where = append(where, "m.risk_level<>'none'")
	}
	if f.Chat != "" {
		where = append(where, "m.chat=?")
		args = append(args, f.Chat)
	}
	if f.Channel != "" {
		where = append(where, "m.channel=?")
		args = append(args, f.Channel)
	}
	if f.After != "" {
		where = append(where, "m.ts>?")
		args = append(args, f.After)
	}
	if f.Q != "" {
		where = append(where, "(lower(m.text) LIKE ? OR lower(m.chat) LIKE ? OR lower(m.sender) LIKE ?)")
		like := "%" + strings.ToLower(f.Q) + "%"
		args = append(args, like, like, like)
	}
	cond := strings.Join(where, " AND ")
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages m WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(messageSelect+` WHERE `+cond+` ORDER BY m.ts DESC, m.created_at DESC LIMIT ? OFFSET ?`, append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []models.Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, m)
	}
	return out, total, rows.Err()
}

// ConversationMessages — bir sohbetin mesajları (eskiden yeniye).
func (s *Store) ConversationMessages(convID int64, limit int) ([]models.Message, error) {
	if limit <= 0 || limit > 1000 {
		limit = 300
	}
	rows, err := s.db.Query(`SELECT * FROM (`+messageSelect+` WHERE m.conversation_id=? ORDER BY m.ts DESC LIMIT ?) ORDER BY ts ASC`, convID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// IngestResult — olay işleme sonucu.
type IngestResult struct {
	Message     models.Message `json:"message"`
	Created     bool           `json:"created"`
	Duplicate   bool           `json:"duplicate"`
	Quarantine  bool           `json:"quarantine"`
	ConvID      int64          `json:"conversationId"`
	ContactID   *int64         `json:"contactId,omitempty"`
	IncidentIDs []int64        `json:"incidentIds,omitempty"`
}

// IngestEvent — relay olayını işler: DLP taraması, sohbet/kişi eşleme, kayıt.
func (s *Store) IngestEvent(ev models.IngestEvent) (IngestResult, error) {
	var res IngestResult
	ev.Text = strings.TrimSpace(ev.Text)
	if ev.Text == "" {
		return res, errors.New("text is required")
	}
	if ev.Chat == "" {
		ev.Chat = "unknown"
	}
	if ev.Direction != "in" && ev.Direction != "out" {
		ev.Direction = "in"
	}
	ev.Channel = models.NormalizeChannel(ev.Channel)
	if ev.TS == "" {
		ev.TS = now()
	}
	if ev.ID == "" {
		ev.ID = fmt.Sprintf("evt_%d", time.Now().UnixNano())
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE id=?`, ev.ID).Scan(&exists); err != nil {
		return res, err
	}
	if exists > 0 {
		res.Duplicate = true
		m, _ := scanMessage(s.db.QueryRow(messageSelect+` WHERE m.id=?`, ev.ID))
		res.Message = m
		res.ConvID = m.Conversation
		res.ContactID = m.ContactID
		return res, nil
	}

	settings := s.GetSettings()
	risk := dlp.ScanText(ev.Text, settings.DLP)
	urlViolated, urlHosts, urlReason := dlp.ScanURLPolicy(ev.Text, settings.URLPolicy)
	quarantine := (settings.DLP.Enabled && settings.DLP.Mode == "quarantine" && risk.Level != "none") ||
		(urlViolated && settings.URLPolicy.Action == "quarantine")

	// Sohbet (conversation) bul / oluştur — (channel, chat) anahtarı.
	var convID int64
	var convContact sql.NullInt64
	err := s.db.QueryRow(`SELECT id, contact_id FROM conversations WHERE channel=? AND chat=?`, ev.Channel, ev.Chat).Scan(&convID, &convContact)
	if errors.Is(err, sql.ErrNoRows) {
		r, e := s.db.Exec(`INSERT INTO conversations(chat, channel, created_at, last_message_at) VALUES(?,?,?,?)`, ev.Chat, ev.Channel, now(), ev.TS)
		if e != nil {
			return res, e
		}
		convID, _ = r.LastInsertId()
	} else if err != nil {
		return res, err
	}

	// Kişi çözümleme: mevcut bağlantı → telefona göre → isme göre → otomatik oluştur.
	var contactID *int64
	if convContact.Valid {
		v := convContact.Int64
		contactID = &v
	} else if c, ok := s.FindContactByPhone(ev.Chat); ok {
		v := c.ID
		contactID = &v
	} else if c, ok := s.FindContactByPhone(ev.From); ok && ev.Direction == "in" {
		v := c.ID
		contactID = &v
	} else if c, ok := s.FindContactByName(ev.Chat); ok {
		v := c.ID
		contactID = &v
	} else if ev.Chat != "unknown" && !strings.HasPrefix(strings.ToLower(ev.Chat), "whatsapp") {
		chat := strings.TrimSpace(ev.Chat)
		newContact := models.Contact{Name: chat, Source: ev.Channel, Owner: settings.Owner}
		if normPhone(chat) != "" && len(normPhone(chat)) >= 10 {
			newContact.Name = "+" + chat
			newContact.Phone = chat
			newContact.PhoneNorm = normPhone(chat)
		}
		if created, e := s.CreateContact(newContact); e == nil {
			v := created.ID
			contactID = &v
		}
	}
	if contactID != nil {
		s.db.Exec(`UPDATE conversations SET contact_id=COALESCE(contact_id, ?) WHERE id=?`, *contactID, convID)
	}

	textToStore := ev.Text
	if quarantine {
		if urlViolated && settings.URLPolicy.Action == "quarantine" {
			textToStore = "[URL politikası karantinası] bağlantı içeriği saklanmadı (" + urlReason + ": " + strings.Join(urlHosts, ", ") + ")"
		} else {
			textToStore = "[DLP karantinası] " + risk.Level + " riskli içerik saklanmadı (" + findingsSummary(risk) + ")"
		}
	}
	findingsJSON, _ := json.Marshal(risk.Findings)
	tags := []string{}
	if risk.Level != "none" && risk.Level != "low" {
		tags = append(tags, "dlp-"+risk.Level)
	}
	if urlViolated {
		tags = append(tags, "url-policy")
	}
	tagsJSON, _ := json.Marshal(tags)
	createdAt := now()
	_, err = s.db.Exec(`INSERT INTO messages(id, conversation_id, chat, channel, contact_id, direction, sender, text, ts, source, sha256, risk_level, risk_score, risk_findings, tags, created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		ev.ID, convID, ev.Chat, ev.Channel, nullID(contactID), ev.Direction, ev.From, textToStore, ev.TS, ev.Source, ev.SHA256,
		risk.Level, risk.Score, string(findingsJSON), string(tagsJSON), createdAt)
	if err != nil {
		return res, err
	}
	flaggedInc := 0
	if risk.Level != "none" {
		flaggedInc = 1
	}
	unreadInc := 0
	if ev.Direction == "in" {
		unreadInc = 1
	}
	s.db.Exec(`UPDATE conversations SET last_message_at=?, last_text=?, message_count=message_count+1, flagged_count=flagged_count+?, unread=unread+? WHERE id=?`,
		ev.TS, truncate(textToStore, 140), flaggedInc, unreadInc, convID)

	msg, _ := scanMessage(s.db.QueryRow(messageSelect+` WHERE m.id=?`, ev.ID))
	res = IngestResult{Message: msg, Created: true, Quarantine: quarantine, ConvID: convID, ContactID: contactID}

	// Otomatik olay (incident) üretimi: DLP risk eşiği ve URL politikası.
	var incidentIDs []int64
	if shouldIncident(risk.Level, settings.AutoIncidentRisk) {
		title := fmt.Sprintf("DLP %s risk — %s", risk.Level, ev.Chat)
		sev := risk.Level
		if sev == "" || sev == "none" {
			sev = "low"
		}
		inc, e := s.CreateIncident(models.Incident{
			Title: title, Description: "DLP bulguları: " + findingsSummary(risk),
			Kind: "dlp", Severity: sev, Status: "open", Priority: priorityForSeverity(sev),
			MessageID: ev.ID, ContactID: contactID, Chat: ev.Chat, Channel: ev.Channel,
		})
		if e == nil {
			incidentIDs = append(incidentIDs, inc.ID)
		}
	}
	if urlViolated {
		inc, e := s.CreateIncident(models.Incident{
			Title:       fmt.Sprintf("URL politikası ihlali — %s", ev.Chat),
			Description: "Gerekçe: " + urlReason + " · host: " + strings.Join(urlHosts, ", "),
			Kind:        "url", Severity: "high", Status: "open", Priority: "high",
			MessageID: ev.ID, ContactID: contactID, Chat: ev.Chat, Channel: ev.Channel,
		})
		if e == nil {
			incidentIDs = append(incidentIDs, inc.ID)
		}
	}
	res.IncidentIDs = incidentIDs

	if s.AfterMessage != nil {
		s.AfterMessage(msg)
	}
	return res, nil
}

func priorityForSeverity(sev string) string {
	switch sev {
	case "critical", "high":
		return "high"
	case "medium":
		return "medium"
	}
	return "low"
}

func shouldIncident(riskLevel, threshold string) bool {
	if threshold == "none" || threshold == "" {
		return false
	}
	return dlp.LevelRank(riskLevel) >= dlp.LevelRank(threshold)
}

func findingsSummary(r models.Risk) string {
	parts := []string{}
	for _, f := range r.Findings {
		parts = append(parts, fmt.Sprintf("%s×%d", f.Type, f.Count))
	}
	return strings.Join(parts, ", ")
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// ---------- Deals ----------

const dealSelect = `SELECT d.id, d.title, d.contact_id, COALESCE(c.name,''), d.company_id, COALESCE(co.name,''), d.stage, d.amount, d.currency, d.probability, d.close_date, d.notes, d.created_at, d.updated_at
  FROM deals d LEFT JOIN contacts c ON c.id=d.contact_id LEFT JOIN companies co ON co.id=d.company_id`

func scanDeal(sc interface{ Scan(...any) error }) (models.Deal, error) {
	var d models.Deal
	var cid, coid sql.NullInt64
	err := sc.Scan(&d.ID, &d.Title, &cid, &d.ContactName, &coid, &d.CompanyName, &d.Stage, &d.Amount, &d.Currency, &d.Probability, &d.CloseDate, &d.Notes, &d.CreatedAt, &d.UpdatedAt)
	if err != nil {
		return d, err
	}
	if cid.Valid {
		d.ContactID = &cid.Int64
	}
	if coid.Valid {
		d.CompanyID = &coid.Int64
	}
	return d, nil
}

// ListDeals — fırsatlar.
func (s *Store) ListDeals(stage, q string) ([]models.Deal, error) {
	rows, err := s.db.Query(dealSelect + ` ORDER BY d.updated_at DESC LIMIT 1000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Deal{}
	ql := strings.ToLower(strings.TrimSpace(q))
	for rows.Next() {
		d, err := scanDeal(rows)
		if err != nil {
			return nil, err
		}
		if stage != "" && d.Stage != stage {
			continue
		}
		if ql != "" && !strings.Contains(strings.ToLower(d.Title+" "+d.ContactName+" "+d.CompanyName), ql) {
			continue
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// GetDeal — tek fırsat.
func (s *Store) GetDeal(id int64) (models.Deal, error) {
	d, err := scanDeal(s.db.QueryRow(dealSelect+` WHERE d.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	return d, err
}

// CreateDeal — fırsat ekler.
func (s *Store) CreateDeal(d models.Deal) (models.Deal, error) {
	if strings.TrimSpace(d.Title) == "" {
		return d, errors.New("title is required")
	}
	if d.Stage == "" {
		d.Stage = "new"
	}
	if d.Currency == "" {
		d.Currency = "TRY"
	}
	if d.Probability == 0 {
		d.Probability = 20
	}
	t := now()
	res, err := s.db.Exec(`INSERT INTO deals(title,contact_id,company_id,stage,amount,currency,probability,close_date,notes,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?)`, d.Title, nullID(d.ContactID), nullID(d.CompanyID), d.Stage, d.Amount, d.Currency, d.Probability, d.CloseDate, d.Notes, t, t)
	if err != nil {
		return d, err
	}
	id, _ := res.LastInsertId()
	return s.GetDeal(id)
}

// UpdateDeal — fırsat günceller; aşama değiştiyse kancayı tetikler.
func (s *Store) UpdateDeal(id int64, d models.Deal) (models.Deal, error) {
	old, err := s.GetDeal(id)
	if err != nil {
		return d, err
	}
	if d.Title == "" {
		d.Title = old.Title
	}
	if d.Stage == "" {
		d.Stage = old.Stage
	}
	if d.Currency == "" {
		d.Currency = old.Currency
	}
	if d.ContactID == nil {
		d.ContactID = old.ContactID
	}
	if d.CompanyID == nil {
		d.CompanyID = old.CompanyID
	}
	_, err = s.db.Exec(`UPDATE deals SET title=?, contact_id=?, company_id=?, stage=?, amount=?, currency=?, probability=?, close_date=?, notes=?, updated_at=? WHERE id=?`,
		d.Title, nullID(d.ContactID), nullID(d.CompanyID), d.Stage, d.Amount, d.Currency, d.Probability, d.CloseDate, d.Notes, now(), id)
	if err != nil {
		return d, err
	}
	out, err := s.GetDeal(id)
	if err == nil && old.Stage != out.Stage && s.AfterDealStage != nil {
		s.AfterDealStage(out, old.Stage, out.Stage)
	}
	return out, err
}

// UpdateDealStage — sadece aşama değiştirir.
func (s *Store) UpdateDealStage(id int64, stage string) (models.Deal, error) {
	d, err := s.GetDeal(id)
	if err != nil {
		return d, err
	}
	d.Stage = stage
	return s.UpdateDeal(id, d)
}

// DeleteDeal — fırsat siler.
func (s *Store) DeleteDeal(id int64) error {
	s.db.Exec(`UPDATE activities SET deal_id=NULL WHERE deal_id=?`, id)
	_, err := s.db.Exec(`DELETE FROM deals WHERE id=?`, id)
	return err
}

// ---------- Activities ----------

const activitySelect = `SELECT a.id, a.type, a.subject, a.notes, a.contact_id, COALESCE(c.name,''), a.deal_id, a.due_at, a.status, a.priority, a.assignee, a.created_at, a.updated_at
  FROM activities a LEFT JOIN contacts c ON c.id=a.contact_id`

func scanActivity(sc interface{ Scan(...any) error }) (models.Activity, error) {
	var a models.Activity
	var cid, did sql.NullInt64
	err := sc.Scan(&a.ID, &a.Type, &a.Subject, &a.Notes, &cid, &a.ContactName, &did, &a.DueAt, &a.Status, &a.Priority, &a.Assignee, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return a, err
	}
	if cid.Valid {
		a.ContactID = &cid.Int64
	}
	if did.Valid {
		a.DealID = &did.Int64
	}
	return a, nil
}

// ListActivities — aktiviteler.
func (s *Store) ListActivities(status, contactID string) ([]models.Activity, error) {
	rows, err := s.db.Query(activitySelect + ` ORDER BY CASE WHEN a.status='open' THEN 0 ELSE 1 END, a.due_at ASC, a.id DESC LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Activity{}
	for rows.Next() {
		a, err := scanActivity(rows)
		if err != nil {
			return nil, err
		}
		if status != "" && a.Status != status {
			continue
		}
		if contactID != "" && (a.ContactID == nil || fmt.Sprint(*a.ContactID) != contactID) {
			continue
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// GetActivity — tek aktivite.
func (s *Store) GetActivity(id int64) (models.Activity, error) {
	a, err := scanActivity(s.db.QueryRow(activitySelect+` WHERE a.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

// CreateActivity — aktivite ekler.
func (s *Store) CreateActivity(a models.Activity) (models.Activity, error) {
	if strings.TrimSpace(a.Subject) == "" {
		return a, errors.New("subject is required")
	}
	if a.Type == "" {
		a.Type = "task"
	}
	if a.Status == "" {
		a.Status = "open"
	}
	if a.Priority == "" {
		a.Priority = "medium"
	}
	t := now()
	res, err := s.db.Exec(`INSERT INTO activities(type,subject,notes,contact_id,deal_id,due_at,status,priority,assignee,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?)`, a.Type, a.Subject, a.Notes, nullID(a.ContactID), nullID(a.DealID), a.DueAt, a.Status, a.Priority, a.Assignee, t, t)
	if err != nil {
		return a, err
	}
	id, _ := res.LastInsertId()
	return s.GetActivity(id)
}

// UpdateActivity — aktivite günceller.
func (s *Store) UpdateActivity(id int64, a models.Activity) (models.Activity, error) {
	old, err := s.GetActivity(id)
	if err != nil {
		return a, err
	}
	if a.Subject == "" {
		a.Subject = old.Subject
	}
	if a.Type == "" {
		a.Type = old.Type
	}
	if a.Status == "" {
		a.Status = old.Status
	}
	if a.Priority == "" {
		a.Priority = old.Priority
	}
	if a.ContactID == nil {
		a.ContactID = old.ContactID
	}
	if a.DealID == nil {
		a.DealID = old.DealID
	}
	_, err = s.db.Exec(`UPDATE activities SET type=?, subject=?, notes=?, contact_id=?, deal_id=?, due_at=?, status=?, priority=?, assignee=?, updated_at=? WHERE id=?`,
		a.Type, a.Subject, a.Notes, nullID(a.ContactID), nullID(a.DealID), a.DueAt, a.Status, a.Priority, a.Assignee, now(), id)
	if err != nil {
		return a, err
	}
	return s.GetActivity(id)
}

// DeleteActivity — aktivite siler.
func (s *Store) DeleteActivity(id int64) error {
	_, err := s.db.Exec(`DELETE FROM activities WHERE id=?`, id)
	return err
}

// ---------- Cases ----------

const caseSelect = `SELECT k.id, k.subject, k.description, k.contact_id, COALESCE(c.name,''), k.status, k.priority, k.case_number, k.created_at, k.updated_at
  FROM cases k LEFT JOIN contacts c ON c.id=k.contact_id`

func scanCase(sc interface{ Scan(...any) error }) (models.Case, error) {
	var k models.Case
	var cid sql.NullInt64
	err := sc.Scan(&k.ID, &k.Subject, &k.Description, &cid, &k.ContactName, &k.Status, &k.Priority, &k.CaseNumber, &k.CreatedAt, &k.UpdatedAt)
	if err != nil {
		return k, err
	}
	if cid.Valid {
		k.ContactID = &cid.Int64
	}
	return k, nil
}

// ListCases — vakalar.
func (s *Store) ListCases(status string) ([]models.Case, error) {
	rows, err := s.db.Query(caseSelect + ` ORDER BY k.id DESC LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Case{}
	for rows.Next() {
		k, err := scanCase(rows)
		if err != nil {
			return nil, err
		}
		if status != "" && k.Status != status {
			continue
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// GetCase — tek vaka.
func (s *Store) GetCase(id int64) (models.Case, error) {
	k, err := scanCase(s.db.QueryRow(caseSelect+` WHERE k.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return k, ErrNotFound
	}
	return k, err
}

// CreateCase — vaka ekler (otomatik vaka numarası).
func (s *Store) CreateCase(k models.Case) (models.Case, error) {
	if strings.TrimSpace(k.Subject) == "" {
		return k, errors.New("subject is required")
	}
	if k.Status == "" {
		k.Status = "open"
	}
	if k.Priority == "" {
		k.Priority = "medium"
	}
	if k.CaseNumber == "" {
		var n int
		s.db.QueryRow(`SELECT COUNT(*)+1 FROM cases`).Scan(&n)
		k.CaseNumber = fmt.Sprintf("CASE-%04d", n)
	}
	t := now()
	res, err := s.db.Exec(`INSERT INTO cases(subject,description,contact_id,status,priority,case_number,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
		k.Subject, k.Description, nullID(k.ContactID), k.Status, k.Priority, k.CaseNumber, t, t)
	if err != nil {
		return k, err
	}
	id, _ := res.LastInsertId()
	return s.GetCase(id)
}

// UpdateCase — vaka günceller.
func (s *Store) UpdateCase(id int64, k models.Case) (models.Case, error) {
	old, err := s.GetCase(id)
	if err != nil {
		return k, err
	}
	if k.Subject == "" {
		k.Subject = old.Subject
	}
	if k.Status == "" {
		k.Status = old.Status
	}
	if k.Priority == "" {
		k.Priority = old.Priority
	}
	if k.ContactID == nil {
		k.ContactID = old.ContactID
	}
	if k.CaseNumber == "" {
		k.CaseNumber = old.CaseNumber
	}
	_, err = s.db.Exec(`UPDATE cases SET subject=?, description=?, contact_id=?, status=?, priority=?, case_number=?, updated_at=? WHERE id=?`,
		k.Subject, k.Description, nullID(k.ContactID), k.Status, k.Priority, k.CaseNumber, now(), id)
	if err != nil {
		return k, err
	}
	return s.GetCase(id)
}

// DeleteCase — vaka siler.
func (s *Store) DeleteCase(id int64) error {
	_, err := s.db.Exec(`DELETE FROM cases WHERE id=?`, id)
	return err
}

// ---------- Templates ----------

// ListTemplates — şablonlar.
func (s *Store) ListTemplates() ([]models.Template, error) {
	rows, err := s.db.Query(`SELECT id, name, category, body, created_at, updated_at FROM templates ORDER BY name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Template{}
	for rows.Next() {
		var t models.Template
		if err := rows.Scan(&t.ID, &t.Name, &t.Category, &t.Body, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// GetTemplate — tek şablon.
func (s *Store) GetTemplate(id int64) (models.Template, error) {
	var t models.Template
	err := s.db.QueryRow(`SELECT id, name, category, body, created_at, updated_at FROM templates WHERE id=?`, id).
		Scan(&t.ID, &t.Name, &t.Category, &t.Body, &t.CreatedAt, &t.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// CreateTemplate — şablon ekler.
func (s *Store) CreateTemplate(t models.Template) (models.Template, error) {
	if strings.TrimSpace(t.Name) == "" || strings.TrimSpace(t.Body) == "" {
		return t, errors.New("name and body are required")
	}
	n := now()
	res, err := s.db.Exec(`INSERT INTO templates(name,category,body,created_at,updated_at) VALUES(?,?,?,?,?)`, t.Name, t.Category, t.Body, n, n)
	if err != nil {
		return t, err
	}
	id, _ := res.LastInsertId()
	return s.GetTemplate(id)
}

// UpdateTemplate — şablon günceller.
func (s *Store) UpdateTemplate(id int64, t models.Template) (models.Template, error) {
	old, err := s.GetTemplate(id)
	if err != nil {
		return t, err
	}
	if t.Name == "" {
		t.Name = old.Name
	}
	if t.Body == "" {
		t.Body = old.Body
	}
	_, err = s.db.Exec(`UPDATE templates SET name=?, category=?, body=?, updated_at=? WHERE id=?`, t.Name, t.Category, t.Body, now(), id)
	if err != nil {
		return t, err
	}
	return s.GetTemplate(id)
}

// DeleteTemplate — şablon siler.
func (s *Store) DeleteTemplate(id int64) error {
	_, err := s.db.Exec(`DELETE FROM templates WHERE id=?`, id)
	return err
}

// ---------- Automation rules ----------

func scanRule(sc interface{ Scan(...any) error }) (models.AutomationRule, error) {
	var r models.AutomationRule
	var enabled int
	var cond, acts string
	err := sc.Scan(&r.ID, &r.Name, &enabled, &r.Trigger, &cond, &acts, &r.RunCount, &r.LastRunAt, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.Enabled = enabled == 1
	json.Unmarshal([]byte(cond), &r.Conditions)
	json.Unmarshal([]byte(acts), &r.Actions)
	if r.Actions == nil {
		r.Actions = []models.Action{}
	}
	return r, nil
}

const ruleSelect = `SELECT id, name, enabled, trigger, conditions, actions, run_count, last_run_at, created_at, updated_at FROM automation_rules`

// ListRules — kurallar.
func (s *Store) ListRules() ([]models.AutomationRule, error) {
	rows, err := s.db.Query(ruleSelect + ` ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.AutomationRule{}
	for rows.Next() {
		r, err := scanRule(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetRule — tek kural.
func (s *Store) GetRule(id int64) (models.AutomationRule, error) {
	r, err := scanRule(s.db.QueryRow(ruleSelect+` WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// CreateRule — kural ekler.
func (s *Store) CreateRule(r models.AutomationRule) (models.AutomationRule, error) {
	if strings.TrimSpace(r.Name) == "" || strings.TrimSpace(r.Trigger) == "" {
		return r, errors.New("name and trigger are required")
	}
	cond, _ := json.Marshal(r.Conditions)
	acts, _ := json.Marshal(r.Actions)
	t := now()
	res, err := s.db.Exec(`INSERT INTO automation_rules(name,enabled,trigger,conditions,actions,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`,
		r.Name, boolInt(r.Enabled), r.Trigger, string(cond), string(acts), t, t)
	if err != nil {
		return r, err
	}
	id, _ := res.LastInsertId()
	return s.GetRule(id)
}

// UpdateRule — kural günceller.
func (s *Store) UpdateRule(id int64, r models.AutomationRule) (models.AutomationRule, error) {
	old, err := s.GetRule(id)
	if err != nil {
		return r, err
	}
	if r.Name == "" {
		r.Name = old.Name
	}
	if r.Trigger == "" {
		r.Trigger = old.Trigger
	}
	cond, _ := json.Marshal(r.Conditions)
	acts, _ := json.Marshal(r.Actions)
	_, err = s.db.Exec(`UPDATE automation_rules SET name=?, enabled=?, trigger=?, conditions=?, actions=?, updated_at=? WHERE id=?`,
		r.Name, boolInt(r.Enabled), r.Trigger, string(cond), string(acts), now(), id)
	if err != nil {
		return r, err
	}
	return s.GetRule(id)
}

// DeleteRule — kural siler.
func (s *Store) DeleteRule(id int64) error {
	_, err := s.db.Exec(`DELETE FROM automation_rules WHERE id=?`, id)
	return err
}

// BumpRuleRun — kural çalışma sayacı.
func (s *Store) BumpRuleRun(id int64) {
	s.db.Exec(`UPDATE automation_rules SET run_count=run_count+1, last_run_at=? WHERE id=?`, now(), id)
}

// AddAutomationLog — çalışma kaydı.
func (s *Store) AddAutomationLog(l models.AutomationLog) {
	s.db.Exec(`INSERT INTO automation_log(rule_id, rule_name, trigger, message_id, actions, status, ts) VALUES(?,?,?,?,?,?,?)`,
		l.RuleID, l.RuleName, l.Trigger, l.MessageID, l.Actions, l.Status, now())
}

// ListAutomationLog — son çalışma kayıtları.
func (s *Store) ListAutomationLog(limit int) ([]models.AutomationLog, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.db.Query(`SELECT id, rule_id, rule_name, trigger, message_id, actions, status, ts FROM automation_log ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.AutomationLog{}
	for rows.Next() {
		var l models.AutomationLog
		if err := rows.Scan(&l.ID, &l.RuleID, &l.RuleName, &l.Trigger, &l.MessageID, &l.Actions, &l.Status, &l.TS); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// ---------- Contact timeline & tags ----------

// TimelineItem — kişi zaman çizelgesi öğesi.
type TimelineItem struct {
	Kind   string `json:"kind"` // message, activity, deal, case
	ID     any    `json:"id"`
	TS     string `json:"ts"`
	Title  string `json:"title"`
	Detail string `json:"detail"`
	Badge  string `json:"badge,omitempty"`
	Risk   string `json:"risk,omitempty"`
}

// ContactTimeline — kişinin mesaj + aktivite + fırsat + vaka geçmişi.
func (s *Store) ContactTimeline(contactID int64) ([]TimelineItem, error) {
	items := []TimelineItem{}
	// Mesajlar (sohbetlerde bağlı olanlar)
	rows, err := s.db.Query(`SELECT m.id, m.ts, m.chat, m.sender, m.text, m.direction, m.risk_level FROM messages m
		WHERE m.contact_id=? OR m.conversation_id IN (SELECT id FROM conversations WHERE contact_id=?) ORDER BY m.ts DESC LIMIT 200`, contactID, contactID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, ts, chat, sender, text, direction, risk string
		rows.Scan(&id, &ts, &chat, &sender, &text, &direction, &risk)
		title := "WhatsApp · " + direction
		if direction == "out" {
			title = "WhatsApp · giden"
		} else {
			title = "WhatsApp · gelen"
		}
		items = append(items, TimelineItem{Kind: "message", ID: id, TS: ts, Title: title, Detail: sender + ": " + text, Badge: chat, Risk: risk})
	}
	rows.Close()
	// Aktiviteler
	rows, err = s.db.Query(`SELECT id, type, subject, notes, due_at, status, created_at FROM activities WHERE contact_id=? ORDER BY created_at DESC LIMIT 100`, contactID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var typ, subject, notes, due, status, created string
		rows.Scan(&id, &typ, &subject, &notes, &due, &status, &created)
		items = append(items, TimelineItem{Kind: "activity", ID: id, TS: created, Title: typ + " · " + subject, Detail: notes, Badge: status})
	}
	rows.Close()
	// Fırsatlar
	rows, err = s.db.Query(`SELECT id, title, stage, amount, updated_at FROM deals WHERE contact_id=? ORDER BY updated_at DESC LIMIT 50`, contactID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var title, stage, updated string
		var amount float64
		rows.Scan(&id, &title, &stage, &amount, &updated)
		items = append(items, TimelineItem{Kind: "deal", ID: id, TS: updated, Title: "Fırsat · " + title, Detail: fmt.Sprintf("%.0f", amount), Badge: stage})
	}
	rows.Close()
	// Vakalar
	rows, err = s.db.Query(`SELECT id, subject, status, priority, created_at FROM cases WHERE contact_id=? ORDER BY created_at DESC LIMIT 50`, contactID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var subject, status, priority, created string
		rows.Scan(&id, &subject, &status, &priority, &created)
		items = append(items, TimelineItem{Kind: "case", ID: id, TS: created, Title: "Vaka · " + subject, Detail: "", Badge: status + "/" + priority})
	}
	rows.Close()
	// Tarihe göre yeniden eskiye sırala.
	for i := 1; i < len(items); i++ {
		for j := i; j > 0 && items[j].TS > items[j-1].TS; j-- {
			items[j], items[j-1] = items[j-1], items[j]
		}
	}
	return items, nil
}

// AddContactTag — kişiye etiket ekler (idempotent).
func (s *Store) AddContactTag(contactID int64, tag string) error {
	tag = strings.TrimSpace(tag)
	if tag == "" {
		return nil
	}
	c, err := s.GetContact(contactID)
	if err != nil {
		return err
	}
	if hasTag(c.Tags, tag) {
		return nil
	}
	c.Tags = append(c.Tags, tag)
	_, err = s.UpdateContact(contactID, c)
	return err
}

// SetContactCompanyByName — kişiyi şirkete bağlar (yoksa oluşturur).
func (s *Store) SetContactCompanyByName(contactID int64, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil
	}
	c, err := s.GetContact(contactID)
	if err != nil {
		return err
	}
	var cid int64
	err = s.db.QueryRow(`SELECT id FROM companies WHERE lower(name)=lower(?) LIMIT 1`, name).Scan(&cid)
	if errors.Is(err, sql.ErrNoRows) {
		co, e := s.CreateCompany(models.Company{Name: name})
		if e != nil {
			return e
		}
		cid = co.ID
	}
	c.CompanyID = &cid
	_, err = s.UpdateContact(contactID, c)
	return err
}

// ---------- Dashboard ----------

// KPI — özet sayılar.
type KPI struct {
	Contacts        int     `json:"contacts"`
	Companies       int     `json:"companies"`
	Conversations   int     `json:"conversations"`
	Messages        int     `json:"messages"`
	MessagesIn      int     `json:"messagesIn"`
	MessagesOut     int     `json:"messagesOut"`
	OpenDeals       int     `json:"openDeals"`
	OpenDealsValue  float64 `json:"openDealsValue"`
	WonDeals        int     `json:"wonDeals"`
	WonValue        float64 `json:"wonValue"`
	OpenTasks       int     `json:"openTasks"`
	OverdueTasks    int     `json:"overdueTasks"`
	OpenCases       int     `json:"openCases"`
	FlaggedTotal    int     `json:"flaggedTotal"`
	Flagged7d       int     `json:"flagged7d"`
	AutomationRuns  int     `json:"automationRuns"`
	AutomationRules int     `json:"automationRules"`
	OpenIncidents   int     `json:"openIncidents"`
	MTTRHours       float64 `json:"mttrHours"`
}

// DayPoint — günlük seri noktası.
type DayPoint struct {
	Day     string `json:"day"`
	In      int    `json:"in"`
	Out     int    `json:"out"`
	Flagged int    `json:"flagged"`
	Tasks   int    `json:"tasks"`
}

// PipelineStage — aşama başına özet.
type PipelineStage struct {
	Stage string  `json:"stage"`
	Count int     `json:"count"`
	Value float64 `json:"value"`
}

// ChatCount — sohbet başına mesaj sayısı.
type ChatCount struct {
	Chat  string `json:"chat"`
	Count int    `json:"count"`
}

// ChannelShare — kanal başına mesaj sayısı (grafik için).
type ChannelShare struct {
	Channel string `json:"channel"`
	Label   string `json:"label"`
	Count   int    `json:"count"`
}

// Dashboard — tüm dashboard verisi.
type Dashboard struct {
	KPI           KPI             `json:"kpi"`
	Daily         []DayPoint      `json:"daily"`
	Hourly        []int           `json:"hourly"`
	Pipeline      []PipelineStage `json:"pipeline"`
	TopChats      []ChatCount     `json:"topChats"`
	RiskBreakdown map[string]int  `json:"riskBreakdown"`
	Channels      []ChannelShare  `json:"channels"`
	IncidentTrend []int           `json:"incidentTrend"`
	Days          int             `json:"days"`
}

// GetDashboard — dashboard KPI + grafik serileri.
func (s *Store) GetDashboard(days int) (Dashboard, error) {
	if days < 7 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	d := Dashboard{Days: days, RiskBreakdown: map[string]int{"none": 0, "low": 0, "medium": 0, "high": 0}}
	q := func(query string, args ...any) int {
		var n int
		s.db.QueryRow(query, args...).Scan(&n)
		return n
	}
	since7 := time.Now().AddDate(0, 0, -7).UTC().Format(time.RFC3339)
	since := time.Now().AddDate(0, 0, -(days - 1)).UTC().Format("2006-01-02")
	nowISO := time.Now().UTC().Format(time.RFC3339)

	d.KPI.Contacts = q(`SELECT COUNT(*) FROM contacts`)
	d.KPI.Companies = q(`SELECT COUNT(*) FROM companies`)
	d.KPI.Conversations = q(`SELECT COUNT(*) FROM conversations`)
	d.KPI.Messages = q(`SELECT COUNT(*) FROM messages`)
	d.KPI.MessagesIn = q(`SELECT COUNT(*) FROM messages WHERE direction='in'`)
	d.KPI.MessagesOut = q(`SELECT COUNT(*) FROM messages WHERE direction='out'`)
	d.KPI.OpenDeals = q(`SELECT COUNT(*) FROM deals WHERE stage NOT IN ('won','lost')`)
	s.db.QueryRow(`SELECT COALESCE(SUM(amount),0) FROM deals WHERE stage NOT IN ('won','lost')`).Scan(&d.KPI.OpenDealsValue)
	d.KPI.WonDeals = q(`SELECT COUNT(*) FROM deals WHERE stage='won'`)
	s.db.QueryRow(`SELECT COALESCE(SUM(amount),0) FROM deals WHERE stage='won'`).Scan(&d.KPI.WonValue)
	d.KPI.OpenTasks = q(`SELECT COUNT(*) FROM activities WHERE status='open'`)
	d.KPI.OverdueTasks = q(`SELECT COUNT(*) FROM activities WHERE status='open' AND due_at<>'' AND due_at < ?`, nowISO)
	d.KPI.OpenCases = q(`SELECT COUNT(*) FROM cases WHERE status IN ('open','pending')`)
	d.KPI.FlaggedTotal = q(`SELECT COUNT(*) FROM messages WHERE risk_level<>'none'`)
	d.KPI.Flagged7d = q(`SELECT COUNT(*) FROM messages WHERE risk_level<>'none' AND ts >= ?`, since7)
	d.KPI.AutomationRuns = q(`SELECT COUNT(*) FROM automation_log`)
	d.KPI.AutomationRules = q(`SELECT COUNT(*) FROM automation_rules WHERE enabled=1`)
	d.KPI.OpenIncidents = q(`SELECT COUNT(*) FROM incidents WHERE status IN ('open','investigating')`)
	var mttr float64
	s.db.QueryRow(`SELECT COALESCE(AVG((julianday(resolved_at) - julianday(created_at)) * 24.0), 0) FROM incidents WHERE resolved_at <> ''`).Scan(&mttr)
	d.KPI.MTTRHours = float64(int(mttr*10+0.5)) / 10

	// Günlük seri (son N gün, boş günler 0).
	dayMap := map[string]*DayPoint{}
	order := []string{}
	for i := days - 1; i >= 0; i-- {
		day := time.Now().AddDate(0, 0, -i).UTC().Format("2006-01-02")
		dayMap[day] = &DayPoint{Day: day}
		order = append(order, day)
	}
	rows, err := s.db.Query(`SELECT substr(ts,1,10) AS day, SUM(CASE WHEN direction='in' THEN 1 ELSE 0 END), SUM(CASE WHEN direction='out' THEN 1 ELSE 0 END), SUM(CASE WHEN risk_level<>'none' THEN 1 ELSE 0 END) FROM messages WHERE substr(ts,1,10) >= ? GROUP BY day`, since)
	if err == nil {
		for rows.Next() {
			var day string
			var in, out, flagged int
			rows.Scan(&day, &in, &out, &flagged)
			if p, ok := dayMap[day]; ok {
				p.In, p.Out, p.Flagged = in, out, flagged
			}
		}
		rows.Close()
	}
	// Günlük görev tamamlama
	rows, err = s.db.Query(`SELECT substr(updated_at,1,10) AS day, COUNT(*) FROM activities WHERE status='done' AND substr(updated_at,1,10) >= ? GROUP BY day`, since)
	if err == nil {
		for rows.Next() {
			var day string
			var n int
			rows.Scan(&day, &n)
			if p, ok := dayMap[day]; ok {
				p.Tasks = n
			}
		}
		rows.Close()
	}
	for _, day := range order {
		d.Daily = append(d.Daily, *dayMap[day])
	}

	// Saatlik dağılım (tüm mesajlar, 0-23).
	d.Hourly = make([]int, 24)
	rows, err = s.db.Query(`SELECT CAST(strftime('%H', ts) AS INTEGER) AS h, COUNT(*) FROM messages WHERE ts <> '' GROUP BY h`)
	if err == nil {
		for rows.Next() {
			var h, n int
			rows.Scan(&h, &n)
			if h >= 0 && h < 24 {
				d.Hourly[h] = n
			}
		}
		rows.Close()
	}

	// Pipeline
	rows, err = s.db.Query(`SELECT stage, COUNT(*), COALESCE(SUM(amount),0) FROM deals GROUP BY stage`)
	if err == nil {
		stageMap := map[string]PipelineStage{}
		for rows.Next() {
			var st PipelineStage
			rows.Scan(&st.Stage, &st.Count, &st.Value)
			stageMap[st.Stage] = st
		}
		rows.Close()
		for _, st := range []string{"new", "contacted", "qualified", "proposal", "negotiation", "won", "lost"} {
			if v, ok := stageMap[st]; ok {
				d.Pipeline = append(d.Pipeline, v)
			} else {
				d.Pipeline = append(d.Pipeline, PipelineStage{Stage: st})
			}
		}
	}

	// En aktif sohbetler
	rows, err = s.db.Query(`SELECT chat, COUNT(*) c FROM messages GROUP BY chat ORDER BY c DESC LIMIT 8`)
	if err == nil {
		for rows.Next() {
			var cc ChatCount
			rows.Scan(&cc.Chat, &cc.Count)
			d.TopChats = append(d.TopChats, cc)
		}
		rows.Close()
	}
	if d.TopChats == nil {
		d.TopChats = []ChatCount{}
	}

	// Risk dağılımı
	rows, err = s.db.Query(`SELECT COALESCE(risk_level,'none'), COUNT(*) FROM messages GROUP BY risk_level`)
	if err == nil {
		for rows.Next() {
			var lvl string
			var n int
			rows.Scan(&lvl, &n)
			if _, ok := d.RiskBreakdown[lvl]; ok {
				d.RiskBreakdown[lvl] = n
			} else {
				d.RiskBreakdown["none"] += n
			}
		}
		rows.Close()
	}

	// Olay trendi (son N gün) ve kanal dağılımı.
	incMap := map[string]int{}
	rows, err = s.db.Query(`SELECT substr(created_at,1,10) AS day, COUNT(*) FROM incidents WHERE substr(created_at,1,10) >= ? GROUP BY day`, since)
	if err == nil {
		for rows.Next() {
			var day string
			var n int
			rows.Scan(&day, &n)
			incMap[day] = n
		}
		rows.Close()
	}
	d.IncidentTrend = make([]int, 0, len(order))
	for _, day := range order {
		d.IncidentTrend = append(d.IncidentTrend, incMap[day])
	}
	chanMap := map[string]int{}
	rows, err = s.db.Query(`SELECT COALESCE(channel,'whatsapp'), COUNT(*) FROM messages GROUP BY channel`)
	if err == nil {
		for rows.Next() {
			var ch string
			var n int
			rows.Scan(&ch, &n)
			chanMap[ch] = n
		}
		rows.Close()
	}
	d.Channels = []ChannelShare{}
	for ch, label := range models.KnownChannels {
		if n, ok := chanMap[ch]; ok && n > 0 {
			d.Channels = append(d.Channels, ChannelShare{Channel: ch, Label: label, Count: n})
		}
	}
	for ch, n := range chanMap {
		if _, known := models.KnownChannels[ch]; !known && n > 0 {
			d.Channels = append(d.Channels, ChannelShare{Channel: ch, Label: ch, Count: n})
		}
	}
	// mesaj sayısına göre azalan sırala
	for i := 1; i < len(d.Channels); i++ {
		for j := i; j > 0 && d.Channels[j].Count > d.Channels[j-1].Count; j-- {
			d.Channels[j], d.Channels[j-1] = d.Channels[j-1], d.Channels[j]
		}
	}

	// Boş günlerde dizi boş kalmasın.
	if d.Pipeline == nil {
		d.Pipeline = []PipelineStage{}
	}
	return d, nil
}

// ---------- Incidents ----------

const incidentSelect = `SELECT i.id, i.title, i.description, i.kind, i.severity, i.status, i.priority, i.assignee,
  i.message_id, i.contact_id, COALESCE(c.name,''), i.chat, i.channel, i.rule_id, i.resolution,
  i.created_at, i.updated_at, i.resolved_at
  FROM incidents i LEFT JOIN contacts c ON c.id = i.contact_id`

func scanIncident(sc interface{ Scan(...any) error }) (models.Incident, error) {
	var in models.Incident
	var cid, rid sql.NullInt64
	err := sc.Scan(&in.ID, &in.Title, &in.Description, &in.Kind, &in.Severity, &in.Status, &in.Priority,
		&in.Assignee, &in.MessageID, &cid, &in.ContactName, &in.Chat, &in.Channel, &rid,
		&in.Resolution, &in.CreatedAt, &in.UpdatedAt, &in.ResolvedAt)
	if err != nil {
		return in, err
	}
	if cid.Valid {
		in.ContactID = &cid.Int64
	}
	if rid.Valid {
		in.RuleID = &rid.Int64
	}
	return in, nil
}

// CreateIncident — yeni güvenlik olayı.
func (s *Store) CreateIncident(in models.Incident) (models.Incident, error) {
	if strings.TrimSpace(in.Title) == "" {
		return in, errors.New("title is required")
	}
	if in.Kind == "" {
		in.Kind = "dlp"
	}
	switch in.Severity {
	case "low", "medium", "high", "critical":
	default:
		in.Severity = "medium"
	}
	if in.Status == "" {
		in.Status = "open"
	}
	if in.Priority == "" {
		in.Priority = priorityForSeverity(in.Severity)
	}
	if in.Channel == "" {
		in.Channel = "whatsapp"
	}
	t := now()
	res, err := s.db.Exec(`INSERT INTO incidents(title, description, kind, severity, status, priority, assignee, message_id, contact_id, chat, channel, rule_id, resolution, created_at, updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		in.Title, in.Description, in.Kind, in.Severity, in.Status, in.Priority, in.Assignee, in.MessageID,
		nullID(in.ContactID), in.Chat, in.Channel, nullID(in.RuleID), in.Resolution, t, t)
	if err != nil {
		return in, err
	}
	id, _ := res.LastInsertId()
	return s.GetIncident(id)
}

// GetIncident — tek olay.
func (s *Store) GetIncident(id int64) (models.Incident, error) {
	in, err := scanIncident(s.db.QueryRow(incidentSelect+` WHERE i.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return in, ErrNotFound
	}
	return in, err
}

// ListIncidents — filtreli olay listesi (en yeni önce).
func (s *Store) ListIncidents(status, severity, channel, q string, limit int) ([]models.Incident, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.db.Query(incidentSelect + ` ORDER BY i.id DESC LIMIT 1000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.Incident{}
	ql := strings.ToLower(strings.TrimSpace(q))
	for rows.Next() {
		in, err := scanIncident(rows)
		if err != nil {
			return nil, err
		}
		if status != "" && in.Status != status {
			continue
		}
		if severity != "" && in.Severity != severity {
			continue
		}
		if channel != "" && in.Channel != channel {
			continue
		}
		if ql != "" && !strings.Contains(strings.ToLower(in.Title+" "+in.Description+" "+in.Chat+" "+in.ContactName), ql) {
			continue
		}
		out = append(out, in)
		if len(out) >= limit {
			break
		}
	}
	return out, rows.Err()
}

// UpdateIncident — olayı günceller (durum çözüldüyse resolved_at).
func (s *Store) UpdateIncident(id int64, in models.Incident) (models.Incident, error) {
	old, err := s.GetIncident(id)
	if err != nil {
		return in, err
	}
	if in.Title == "" {
		in.Title = old.Title
	}
	if in.Description == "" {
		in.Description = old.Description
	}
	if in.Kind == "" {
		in.Kind = old.Kind
	}
	if in.Severity == "" {
		in.Severity = old.Severity
	}
	if in.Status == "" {
		in.Status = old.Status
	}
	if in.Priority == "" {
		in.Priority = old.Priority
	}
	if in.Assignee == "" {
		in.Assignee = old.Assignee
	}
	if in.ContactID == nil {
		in.ContactID = old.ContactID
	}
	if in.Channel == "" {
		in.Channel = old.Channel
	}
	if in.Resolution == "" {
		in.Resolution = old.Resolution
	}
	resolvedAt := old.ResolvedAt
	t := now()
	if in.Status == "resolved" && resolvedAt == "" {
		resolvedAt = t
	}
	if in.Status != "resolved" {
		resolvedAt = ""
	}
	_, err = s.db.Exec(`UPDATE incidents SET title=?, description=?, kind=?, severity=?, status=?, priority=?, assignee=?, chat=?, channel=?, resolution=?, updated_at=?, resolved_at=? WHERE id=?`,
		in.Title, in.Description, in.Kind, in.Severity, in.Status, in.Priority, in.Assignee, in.Chat, in.Channel, in.Resolution, t, resolvedAt, id)
	if err != nil {
		return in, err
	}
	return s.GetIncident(id)
}

// DeleteIncident — olayı siler.
func (s *Store) DeleteIncident(id int64) error {
	_, err := s.db.Exec(`DELETE FROM incidents WHERE id=?`, id)
	return err
}

// ChannelStats — kanal başına sohbet/mesaj/riskli/olay sayıları.
func (s *Store) ChannelStats() ([]models.ChannelStat, error) {
	by := map[string]*models.ChannelStat{}
	get := func(ch string) *models.ChannelStat {
		if by[ch] == nil {
			by[ch] = &models.ChannelStat{Channel: ch, Label: models.ChannelLabel(ch)}
		}
		return by[ch]
	}
	// mesaj sayıları + son zaman
	rows, err := s.db.Query(`SELECT COALESCE(channel,'whatsapp'), COUNT(*), SUM(CASE WHEN risk_level<>'none' THEN 1 ELSE 0 END), COALESCE(MAX(ts),'') FROM messages GROUP BY channel`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var ch, last string
		var msgs, flagged int
		if err := rows.Scan(&ch, &msgs, &flagged, &last); err != nil {
			rows.Close()
			return nil, err
		}
		st := get(ch)
		st.Messages = msgs
		st.Flagged = flagged
		st.LastAt = last
	}
	rows.Close()
	// sohbet sayıları
	rows, err = s.db.Query(`SELECT COALESCE(channel,'whatsapp'), COUNT(*) FROM conversations GROUP BY channel`)
	if err == nil {
		for rows.Next() {
			var ch string
			var n int
			rows.Scan(&ch, &n)
			get(ch).Conversations = n
		}
		rows.Close()
	}
	// olay sayıları
	rows, err = s.db.Query(`SELECT COALESCE(channel,'whatsapp'), COUNT(*) FROM incidents GROUP BY channel`)
	if err == nil {
		for rows.Next() {
			var ch string
			var n int
			rows.Scan(&ch, &n)
			get(ch).Incidents = n
		}
		rows.Close()
	}
	// bilinen tüm kanallar (sıfır olsa da) sırayla
	out := []models.ChannelStat{}
	order := []string{"whatsapp", "telegram", "imessage", "wechat", "line", "signal", "slack", "teams", "sms", "rcs", "email", "call", "web"}
	seen := map[string]bool{}
	for _, ch := range order {
		seen[ch] = true
		if st, ok := by[ch]; ok {
			out = append(out, *st)
		} else {
			out = append(out, models.ChannelStat{Channel: ch, Label: models.ChannelLabel(ch)})
		}
	}
	for ch, st := range by {
		if !seen[ch] {
			out = append(out, *st)
		}
	}
	return out, nil
}
