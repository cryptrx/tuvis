#!/usr/bin/env bash
# Tuvis CRM — yerel çalıştırma betiği (loopback; token kalıcıdır).
# Kullanım: ./run.sh [--addr 127.0.0.1:8810] [--db data/crm.db]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

ADDR="${CRM_ADDR:-127.0.0.1:8810}"
DB="${CRM_DB:-data/crm.db}"
TOKEN_FILE="${CRM_TOKEN_FILE:-$(dirname "$DB")/.token}"
DATA_DIR="$(dirname "$DB")"
mkdir -p "$DATA_DIR" bin

echo "→ derleme…"
go build -o bin/crm ./cmd/crm

# Token: ortamda yoksa dosyadan oku / üret (main.go ile aynı öncelik).
if [[ -z "${CRM_TOKEN:-}" && -s "$TOKEN_FILE" ]]; then
  TOKEN="$(tr -d '[:space:]' < "$TOKEN_FILE")"
elif [[ -n "${CRM_TOKEN:-}" ]]; then
  TOKEN="$CRM_TOKEN"
else
  TOKEN="$(openssl rand -hex 24)"
  umask 077
  printf '%s\n' "$TOKEN" > "$TOKEN_FILE"
fi
umask 077

PID_FILE="$DATA_DIR/crm.pid"
LOG_FILE="$DATA_DIR/crm.log"

# Çalışan eski süreç varsa durdur (yalnızca bu dizindeki bin/crm).
if [[ -f "$PID_FILE" ]]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "$OLD_PID" ]] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$OLD_PID" 2>/dev/null || break; sleep 0.1; done
  fi
fi

CRM_TOKEN="$TOKEN" nohup ./bin/crm -addr "$ADDR" -db "$DB" -token-file "$TOKEN_FILE" >> "$LOG_FILE" 2>&1 &
echo $! > "$PID_FILE"

# Sağlık kontrolü
HEALTH="http://${ADDR}/api/health"
for _ in $(seq 1 50); do
  if curl -s --noproxy '*' -m 1 "$HEALTH" | grep -q '"ok":true'; then break; fi
  sleep 0.1
done

echo
echo "✔ Tuvis CRM çalışıyor"
echo "  Panel   : http://${ADDR}/"
echo "  Token   : ${TOKEN}"
echo "  Token dosyası: ${TOKEN_FILE}  (panelde bu değeri girin)"
echo "  Günlük  : ${LOG_FILE}   PID: $(cat "$PID_FILE")"
echo "  Durdur  : ./stop.sh"
