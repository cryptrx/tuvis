// Tuvis CRM — Go + SQLite + daisyUI/ApexCharts yönetim paneli.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"tuvis/crm/internal/api"
	"tuvis/crm/internal/automation"
	"tuvis/crm/internal/store"
	"tuvis/crm/internal/token"
)

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	addr := flag.String("addr", envOr("CRM_ADDR", "127.0.0.1:8810"), "dinleme adresi")
	dbPath := flag.String("db", envOr("CRM_DB", "crm/data/crm.db"), "SQLite veritabanı yolu")
	tokenFlag := flag.String("token", envOr("CRM_TOKEN", ""), "API/panel token'ı (boşsa sırayla CRM_TOKEN_FILE / data/.token / rastgele)")
	tokenFile := flag.String("token-file", envOr("CRM_TOKEN_FILE", ""), "token dosyası (boşsa db dizinindeki .token)")
	flag.Parse()

	dbDir := filepath.Dir(*dbPath)
	if dbDir != "." && dbDir != "" {
		if err := os.MkdirAll(dbDir, 0o755); err != nil {
			log.Fatalf("db dizini oluşturulamadı: %v", err)
		}
	}
	tokPath := *tokenFile
	if tokPath == "" {
		tokPath = filepath.Join(dbDir, ".token")
	}
	res, err := token.Resolve(*tokenFlag, envOr("CRM_TOKEN", ""), tokPath)
	if err != nil {
		log.Fatalf("token çözümlenemedi: %v", err)
	}
	apiToken := res.Token

	st, err := store.Open(*dbPath)
	if err != nil {
		log.Fatalf("veritabanı açılamadı: %v", err)
	}
	defer st.Close()

	eng := automation.New(st)
	a := api.New(st, eng, apiToken)

	srv := &http.Server{
		Addr:              *addr,
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		log.Printf("Tuvis CRM başlatıldı → http://%s", *addr)
		log.Printf("Panel: http://%s/", *addr)
		switch res.Source {
		case token.SourceFlag:
			log.Printf("Token kaynağı: -token bayrağı")
		case token.SourceEnv:
			log.Printf("Token kaynağı: CRM_TOKEN ortam değişkeni")
		case token.SourceFile:
			log.Printf("Token kaynağı: %s", res.Path)
		default:
			log.Printf("Token üretildi ve kaydedildi: %s (panel girişi için bu dosyadaki değeri kullanın)", res.Path)
		}
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("sunucu hatası: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
	log.Println("Tuvis CRM kapatıldı.")
}
