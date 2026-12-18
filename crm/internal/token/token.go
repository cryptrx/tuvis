// Package token — CRM panel/API token'ının çözümlenmesi ve kalıcılığı.
package token

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
)

// Source — token'ın nereden geldiği.
type Source string

const (
	SourceFlag     Source = "flag"
	SourceEnv      Source = "env"
	SourceFile     Source = "file"
	SourceGenerate Source = "generated"
)

// Result — çözümleme sonucu.
type Result struct {
	Token  string
	Source Source
	Path   string // dosyadan okunduysa/üretildiyse dosya yolu
}

// Generate — 48 karakterlik rastgele token üretir.
func Generate() string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Resolve — token'ı sırayla çözer: bayrak > ortam değişkeni > dosya > yeni üret.
// Dosya yoksa üretilen token 0600 izinle dosyaya yazılır; böylece yeniden
// başlatmalarda panel token'ı değişmez. Boş token asla kabul edilmez.
func Resolve(flagVal, envVal, filePath string) (Result, error) {
	if v := strings.TrimSpace(flagVal); v != "" {
		return Result{Token: v, Source: SourceFlag}, nil
	}
	if v := strings.TrimSpace(envVal); v != "" {
		return Result{Token: v, Source: SourceEnv}, nil
	}
	if filePath != "" {
		if raw, err := os.ReadFile(filePath); err == nil {
			if v := strings.TrimSpace(string(raw)); v != "" {
				return Result{Token: v, Source: SourceFile, Path: filePath}, nil
			}
		}
	}
	tok := Generate()
	if filePath != "" {
		if dir := filepath.Dir(filePath); dir != "." && dir != "" {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return Result{Token: tok, Source: SourceGenerate}, nil
			}
		}
		if err := os.WriteFile(filePath, []byte(tok+"\n"), 0o600); err == nil {
			return Result{Token: tok, Source: SourceGenerate, Path: filePath}, nil
		}
	}
	return Result{Token: tok, Source: SourceGenerate}, nil
}
