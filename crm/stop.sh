#!/usr/bin/env bash
# Tuvis CRM — çalışan sunucuyu durdurur (yalnızca bu dizindeki pid).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB="${CRM_DB:-data/crm.db}"
[[ "$DB" = /* ]] || DB="$ROOT/$DB"
PID_FILE="$(dirname "$DB")/crm.pid"
if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
    echo "✔ CRM durduruldu (pid $PID)"
  else
    echo "zaten çalışmıyor"
  fi
  rm -f "$PID_FILE"
else
  echo "pid dosyası yok: $PID_FILE"
fi
