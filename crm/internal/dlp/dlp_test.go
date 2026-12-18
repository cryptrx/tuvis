package dlp

import (
	"testing"

	"tuvis/crm/internal/models"
)

func TestLuhn(t *testing.T) {
	if !LuhnValid("4111111111111111") {
		t.Fatal("geçerli kart reddedildi")
	}
	if LuhnValid("4111111111111112") {
		t.Fatal("geçersiz kart kabul edildi")
	}
}

func TestTCKN(t *testing.T) {
	if !TCKNValid("10000000146") {
		t.Fatal("geçerli TCKN reddedildi")
	}
	if TCKNValid("10000000147") {
		t.Fatal("geçersiz TCKN kabul edildi")
	}
	if TCKNValid("00000000000") {
		t.Fatal("sıfırla başlayan TCKN kabul edildi")
	}
}

func TestIBAN(t *testing.T) {
	if !IBANValid("TR330006100519786457841326") {
		t.Fatal("geçerli IBAN reddedildi")
	}
	if IBANValid("TR330006100519786457841327") {
		t.Fatal("geçersiz IBAN kabul edildi")
	}
}

func TestScanCategories(t *testing.T) {
	rules := models.DLPSettings{Enabled: true, Mode: "monitor", Keywords: []string{"gizli", "proje-x"}}
	cases := []struct {
		text string
		typ  string
	}{
		{"kart 4111 1111 1111 1111", "credit_card"},
		{"tckn 10000000146", "tckn"},
		{"iban TR33 0006 1005 1978 6457 8413 26", "iban"},
		{"mail ornek@example.com", "email"},
		{"ara 0532 111 22 33", "phone"},
		{"link http://bit.ly/abc", "phishing_url"},
		{"bu gizli bir mesaj", "keyword"},
	}
	for _, c := range cases {
		r := ScanText(c.text, rules)
		found := false
		for _, f := range r.Findings {
			if f.Type == c.typ {
				found = true
			}
		}
		if !found {
			t.Errorf("%q için %s bulunamadı: %+v", c.text, c.typ, r)
		}
	}
}

func TestScanEmptyAndDisabled(t *testing.T) {
	rules := models.DLPSettings{Enabled: true, Mode: "monitor"}
	if r := ScanText("merhaba nasılsın", rules); r.Level != "none" || len(r.Findings) != 0 {
		t.Fatalf("temiz metin riskli: %+v", r)
	}
	off := models.DLPSettings{Enabled: false, Mode: "monitor", Keywords: []string{"gizli"}}
	if r := ScanText("gizli", off); r.Level != "none" {
		t.Fatalf("kapalı DLP taramalı: %+v", r)
	}
}

func TestScanNoRawEcho(t *testing.T) {
	rules := models.DLPSettings{Enabled: true, Mode: "monitor"}
	r := ScanText("kart 4111111111111111", rules)
	for _, f := range r.Findings {
		if f.Type == "credit_card" && f.Count != 1 {
			t.Fatalf("beklenmeyen adet: %+v", f)
		}
	}
}

func TestTurkishCaseKeyword(t *testing.T) {
	rules := models.DLPSettings{Enabled: true, Mode: "monitor", Keywords: []string{"İSTİHBARAT"}}
	r := ScanText("bu bir istihbarat raporu", rules)
	if len(r.Findings) == 0 || r.Findings[0].Type != "keyword" {
		t.Fatalf("Türkçe harf eşleşmesi başarısız: %+v", r)
	}
}
