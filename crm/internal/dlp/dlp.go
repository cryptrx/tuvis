// Package dlp — Veri Kaybı Önleme ve zararlı bağlantı sezgileri.
// server/lib/dlp.js mantığının Go portu; ham eşleşme saklanmaz/dönmez.
package dlp

import (
	"regexp"
	"strings"

	"tuvis/crm/internal/models"
)

var weights = map[string]int{
	"credit_card":  50,
	"tckn":         40,
	"iban":         30,
	"keyword":      35,
	"phishing_url": 50,
	"phone":        15,
	"email":        10,
}

var severity = map[string]string{
	"credit_card":  "high",
	"tckn":         "high",
	"phishing_url": "high",
	"iban":         "medium",
	"keyword":      "medium",
	"phone":        "low",
	"email":        "low",
}

var shorteners = map[string]bool{
	"bit.ly": true, "tinyurl.com": true, "t.co": true, "goo.gl": true, "ow.ly": true,
	"is.gd": true, "buff.ly": true, "cutt.ly": true, "rb.gy": true, "shorturl.at": true,
	"rebrand.ly": true, "tiny.cc": true, "s.id": true, "lnkd.in": true, "t.ly": true,
	"shorte.st": true, "adf.ly": true, "bl.ink": true,
}

var riskyTLDs = map[string]bool{
	"zip": true, "mov": true, "top": true, "xyz": true, "click": true, "country": true,
	"gq": true, "tk": true, "ml": true, "cf": true, "work": true, "loan": true,
	"icu": true, "buzz": true, "cam": true, "rest": true, "sbs": true, "cfd": true,
	"fit": true, "monster": true,
}

var (
	reEmail       = regexp.MustCompile(`(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,24}`)
	reCardCand    = regexp.MustCompile(`(?:\d[ -]?){12,18}\d`)
	reTCKN        = regexp.MustCompile(`[1-9]\d{10}`)
	reIBAN        = regexp.MustCompile(`\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b`)
	rePhone       = regexp.MustCompile(`(?:\+?90[\s.\-]?|0)?\(?5\d{2}\)?[\s.\-]?\d{3}[\s.\-]?\d{2}[\s.\-]?\d{2}`)
	reURLCand     = regexp.MustCompile(`(?i)(?:https?://|www\.)[^\s<>"'` + "`" + `]+|(?:[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:/[^\s<>"'` + "`" + `]*)?`)
	reScheme      = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.\-]*://`)
	reIPv4        = regexp.MustCompile(`^\d{1,3}(\.\d{1,3}){3}$`)
	reIBANCompact = regexp.MustCompile(`^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$`)
)

// LuhnValid — kart numarası Luhn doğrulaması.
func LuhnValid(digits string) bool {
	if len(digits) < 13 || len(digits) > 19 {
		return false
	}
	sum := 0
	double := false
	for i := len(digits) - 1; i >= 0; i-- {
		c := digits[i]
		if c < '0' || c > '9' {
			return false
		}
		n := int(c - '0')
		if double {
			n *= 2
			if n > 9 {
				n -= 9
			}
		}
		sum += n
		double = !double
	}
	return sum%10 == 0
}

// TCKNValid — T.C. kimlik numarası doğrulaması.
func TCKNValid(value string) bool {
	if len(value) != 11 || value[0] == '0' {
		return false
	}
	d := make([]int, 11)
	for i := 0; i < 11; i++ {
		if value[i] < '0' || value[i] > '9' {
			return false
		}
		d[i] = int(value[i] - '0')
	}
	odd := d[0] + d[2] + d[4] + d[6] + d[8]
	even := d[1] + d[3] + d[5] + d[7]
	if ((odd*7-even)%10+10)%10 != d[9] {
		return false
	}
	sum10 := 0
	for i := 0; i < 10; i++ {
		sum10 += d[i]
	}
	return sum10%10 == d[10]
}

// IBANValid — IBAN mod 97 doğrulaması.
func IBANValid(value string) bool {
	raw := strings.ToUpper(strings.Join(strings.Fields(value), ""))
	if !reIBANCompact.MatchString(raw) {
		return false
	}
	rearranged := raw[4:] + raw[:4]
	remainder := 0
	for i := 0; i < len(rearranged); i++ {
		ch := rearranged[i]
		if ch >= 'A' && ch <= 'Z' {
			piece := itoa(int(ch-'A') + 10)
			for j := 0; j < len(piece); j++ {
				remainder = (remainder*10 + int(piece[j]-'0')) % 97
			}
		} else if ch >= '0' && ch <= '9' {
			remainder = (remainder*10 + int(ch-'0')) % 97
		} else {
			return false
		}
	}
	return remainder == 1
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

func addFinding(mapF map[string]*models.Finding, order *[]string, typ string, reasons ...string) {
	f, ok := mapF[typ]
	if !ok {
		f = &models.Finding{Type: typ, Severity: severity[typ], Count: 0}
		mapF[typ] = f
		*order = append(*order, typ)
	}
	f.Count++
	if len(reasons) > 0 {
		for _, r := range reasons {
			found := false
			for _, ex := range f.Reasons {
				if ex == r {
					found = true
					break
				}
			}
			if !found {
				f.Reasons = append(f.Reasons, r)
			}
		}
	}
}

func scanCreditCards(text string, m map[string]*models.Finding, order *[]string) {
	for _, cand := range reCardCand.FindAllString(text, -1) {
		digits := strings.Map(func(r rune) rune {
			if r >= '0' && r <= '9' {
				return r
			}
			return -1
		}, cand)
		if LuhnValid(digits) {
			addFinding(m, order, "credit_card")
		}
	}
}

func scanTCKN(text string, m map[string]*models.Finding, order *[]string) {
	for _, cand := range reTCKN.FindAllString(text, -1) {
		if TCKNValid(cand) {
			addFinding(m, order, "tckn")
		}
	}
}

func scanIBAN(text string, m map[string]*models.Finding, order *[]string) {
	for _, cand := range reIBAN.FindAllString(text, -1) {
		if IBANValid(strings.Join(strings.Fields(cand), "")) {
			addFinding(m, order, "iban")
		}
	}
}

func scanPhones(text string, m map[string]*models.Finding, order *[]string) {
	withoutCards := reCardCand.ReplaceAllString(text, " ")
	if rePhone.MatchString(withoutCards) {
		addFinding(m, order, "phone")
	}
}

func urlReasons(raw string) []string {
	var reasons []string
	withScheme := raw
	if !reScheme.MatchString(withScheme) {
		withScheme = "http://" + withScheme
	}
	// net/url yok; basit ayrıştırma.
	rest := withScheme
	if idx := strings.Index(rest, "://"); idx >= 0 {
		rest = rest[idx+3:]
	}
	authority := rest
	if idx := strings.IndexAny(rest, "/?#"); idx >= 0 {
		authority = rest[:idx]
	}
	if at := strings.LastIndex(authority, "@"); at >= 0 {
		reasons = append(reasons, "userinfo")
		authority = authority[at+1:]
	}
	host := authority
	if idx := strings.Index(host, ":"); idx >= 0 {
		host = host[:idx]
	}
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if host == "" {
		return reasons
	}
	if reIPv4.MatchString(host) {
		reasons = append(reasons, "ip_host")
	}
	if strings.HasPrefix(host, "xn--") || strings.Contains(host, ".xn--") {
		reasons = append(reasons, "punycode")
	}
	if shorteners[host] {
		reasons = append(reasons, "shortener")
	}
	parts := strings.Split(host, ".")
	tld := parts[len(parts)-1]
	if riskyTLDs[tld] {
		reasons = append(reasons, "risky_tld")
	}
	if len(host) > 60 || strings.Count(host, "-") >= 4 {
		reasons = append(reasons, "suspicious_host")
	}
	if len(parts) >= 6 {
		reasons = append(reasons, "deep_subdomain")
	}
	return reasons
}

func scanURLs(text string, m map[string]*models.Finding, order *[]string) {
	withoutEmails := reEmail.ReplaceAllString(text, " ")
	for _, cand := range reURLCand.FindAllString(withoutEmails, -1) {
		reasons := urlReasons(cand)
		if len(reasons) > 0 {
			addFinding(m, order, "phishing_url", reasons...)
		}
	}
}

func scanKeywords(text string, keywords []string, m map[string]*models.Finding, order *[]string) {
	if len(keywords) == 0 {
		return
	}
	hay := trLowerStr(text)
	for _, kw := range keywords {
		kw = strings.TrimSpace(kw)
		if kw == "" {
			continue
		}
		if strings.Contains(hay, trLowerStr(kw)) {
			addFinding(m, order, "keyword")
		}
	}
}

// trLowerStr — Türkçe büyük/küçük harf dönüşümü (İ→i, I→ı).
func trLowerStr(in string) string {
	in = strings.ReplaceAll(in, "İ", "i")
	in = strings.ReplaceAll(in, "I", "ı")
	return strings.ToLower(in)
}

// NormalizeRules — kural setini güvenli hale getirir.
func NormalizeRules(in *models.DLPSettings) models.DLPSettings {
	out := models.DLPSettings{Enabled: true, Mode: "monitor"}
	if in == nil {
		return out
	}
	out.Enabled = in.Enabled
	if in.Mode == "quarantine" || in.Mode == "monitor" {
		out.Mode = in.Mode
	}
	seen := map[string]bool{}
	for _, k := range in.Keywords {
		k = strings.TrimSpace(k)
		if len([]rune(k)) < 2 || len([]rune(k)) > 100 || seen[strings.ToLower(k)] {
			continue
		}
		seen[strings.ToLower(k)] = true
		out.Keywords = append(out.Keywords, k)
		if len(out.Keywords) >= 100 {
			break
		}
	}
	out.Profiles = append([]string{}, in.Profiles...)
	return out
}

// ScanText — metni tarar; sonuç ham eşleşme içermez.
func ScanText(text string, rules models.DLPSettings) models.Risk {
	empty := models.Risk{Level: "none", Score: 0, Findings: []models.Finding{}}
	if !rules.Enabled || strings.TrimSpace(text) == "" {
		return empty
	}
	m := map[string]*models.Finding{}
	var order []string
	scanCreditCards(text, m, &order)
	scanTCKN(text, m, &order)
	scanIBAN(text, m, &order)
	if reEmail.MatchString(text) {
		addFinding(m, &order, "email")
	}
	scanPhones(text, m, &order)
	scanURLs(text, m, &order)
	scanKeywords(text, rules.Keywords, m, &order)

	if len(order) == 0 {
		return empty
	}
	findings := make([]models.Finding, 0, len(order))
	score := 0
	for _, typ := range order {
		f := m[typ]
		score += weights[typ] + min(3, max(0, f.Count-1))*5
		findings = append(findings, *f)
	}
	if score > 100 {
		score = 100
	}
	level := "low"
	if score >= 60 {
		level = "high"
	} else if score >= 30 {
		level = "medium"
	}
	return models.Risk{Level: level, Score: score, Findings: findings}
}

// LevelRank — seviye karşılaştırması için sıra.
func LevelRank(level string) int {
	switch level {
	case "high":
		return 3
	case "medium":
		return 2
	case "low":
		return 1
	}
	return 0
}

// ExtractHosts — metindeki URL adaylarının host'larını (küçük harf) döndürür.
func ExtractHosts(text string) []string {
	withoutEmails := reEmail.ReplaceAllString(text, " ")
	cands := reURLCand.FindAllString(withoutEmails, -1)
	seen := map[string]bool{}
	var hosts []string
	for _, raw := range cands {
		withScheme := raw
		if !reScheme.MatchString(withScheme) {
			withScheme = "http://" + withScheme
		}
		rest := withScheme
		if idx := strings.Index(rest, "://"); idx >= 0 {
			rest = rest[idx+3:]
		}
		authority := rest
		if idx := strings.IndexAny(rest, "/?#"); idx >= 0 {
			authority = rest[:idx]
		}
		if at := strings.LastIndex(authority, "@"); at >= 0 {
			authority = authority[at+1:]
		}
		host := authority
		if idx := strings.Index(host, ":"); idx >= 0 {
			host = host[:idx]
		}
		host = strings.TrimSuffix(strings.ToLower(host), ".")
		if host == "" || seen[host] {
			continue
		}
		seen[host] = true
		hosts = append(hosts, host)
	}
	return hosts
}

// MatchHost — host, desenle eşleşiyor mu (tam eşleşme veya *.alanadi.com joker).
func MatchHost(host, pattern string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	pattern = strings.ToLower(strings.TrimSpace(pattern))
	pattern = strings.TrimPrefix(pattern, "*.")
	if host == pattern {
		return true
	}
	return strings.HasSuffix(host, "."+pattern)
}

// ScanURLPolicy — metindeki URL'ler politikayı ihlal ediyor mu?
// Dönen: ihlal var mı, ihlal eden host'lar, gerekçe (blocked | not_allowed).
func ScanURLPolicy(text string, p models.URLPolicy) (bool, []string, string) {
	if !p.Enabled {
		return false, nil, ""
	}
	hosts := ExtractHosts(text)
	if len(hosts) == 0 {
		return false, nil, ""
	}
	var blocked []string
	for _, h := range hosts {
		for _, b := range p.Blocklist {
			if MatchHost(h, b) {
				blocked = append(blocked, h)
				break
			}
		}
	}
	if len(blocked) > 0 {
		return true, blocked, "blocked"
	}
	if len(p.Allowlist) > 0 {
		var notAllowed []string
		for _, h := range hosts {
			ok := false
			for _, a := range p.Allowlist {
				if MatchHost(h, a) {
					ok = true
					break
				}
			}
			if !ok {
				notAllowed = append(notAllowed, h)
			}
		}
		if len(notAllowed) > 0 {
			return true, notAllowed, "not_allowed"
		}
	}
	return false, nil, ""
}
