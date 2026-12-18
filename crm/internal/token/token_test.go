package token

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolvePrecedence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".token")

	// 1) bayrak en yüksek öncelik
	r, err := Resolve("flag-tok", "env-tok", path)
	if err != nil || r.Token != "flag-tok" || r.Source != SourceFlag {
		t.Fatalf("bayrak: %+v %v", r, err)
	}
	// 2) ortam değişkeni
	r, err = Resolve("", "env-tok", path)
	if err != nil || r.Token != "env-tok" || r.Source != SourceEnv {
		t.Fatalf("env: %+v %v", r, err)
	}
	// 3) dosya yoksa üretir ve yazar
	r, err = Resolve("", "", path)
	if err != nil || len(r.Token) != 48 || r.Source != SourceGenerate || r.Path != path {
		t.Fatalf("generate: %+v %v", r, err)
	}
	raw, err := os.ReadFile(path)
	if err != nil || strings.TrimSpace(string(raw)) != r.Token {
		t.Fatalf("dosyaya yazılmadı: %v", err)
	}
	info, _ := os.Stat(path)
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("dosya izni 0600 olmalı: %o", info.Mode().Perm())
	}
	// 4) sonraki çağrı aynı token'ı dosyadan okur (yeniden başlatmada değişmez)
	r2, err := Resolve("", "", path)
	if err != nil || r2.Token != r.Token || r2.Source != SourceFile {
		t.Fatalf("file: %+v %v", r2, err)
	}
	// 5) boş satırlı dosya yeni token üretir
	os.WriteFile(path, []byte("\n  \n"), 0o600)
	r3, err := Resolve("", "", path)
	if err != nil || len(r3.Token) != 48 || r3.Token == r.Token {
		t.Fatalf("boş dosya: %+v %v", r3, err)
	}
}
