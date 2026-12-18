// Tuvis CRM — Go + SQLite + daisyUI/ApexCharts yönetim paneli.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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
)

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func randomToken() string {
	b := make([]byte, 24)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func main() {
	addr := flag.String("addr", envOr("CRM_ADDR", "127.0.0.1:8810"), "dinleme adresi")
	dbPath := flag.String("db", envOr("CRM_DB", "crm/data/crm.db"), "SQLite veritabanı yolu")
	token := flag.String("token", envOr("CRM_TOKEN", ""), "API/panel token'ı (boşsa rastgele üretilir)")
	flag.Parse()

	if dir := filepath.Dir(*dbPath); dir != "." && dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			log.Fatalf("db dizini oluşturulamadı: %v", err)
		}
	}
	st, err := store.Open(*dbPath)
	if err != nil {
		log.Fatalf("veritabanı açılamadı: %v", err)
	}
	defer st.Close()

	eng := automation.New(st)

	apiToken := *token
	generated := false
	if apiToken == "" {
		apiToken = randomToken()
		generated = true
	}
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
		if generated {
			log.Printf("CRM_TOKEN (bu oturum için rastgele): %s", apiToken)
		} else {
			log.Printf("CRM_TOKEN: ortam değişkeninden okundu")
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
