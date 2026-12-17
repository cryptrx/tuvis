#!/usr/bin/env bash
# OSINT / Pentest Lab — tek komutla temizlik (LAB / PENTEST ARTEFAKTI).
# Yalnızca /home/x/tuvis-osint-lab altındaki lab dosyalarına dokunur; idempotenttir.
set -euo pipefail

EXPECTED_ROOT="/home/x/tuvis-osint-lab"
SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "$SCRIPT_DIR" != "$EXPECTED_ROOT" ]]; then
  echo "HATA: Bu betik yalnızca $EXPECTED_ROOT içinden çalıştırılmalı (şu an: $SCRIPT_DIR)." >&2
  exit 1
fi
ROOT="$EXPECTED_ROOT"
cd "$ROOT"

DATA_DIR="$ROOT/server/data"
PID_FILE="$DATA_DIR/server.pid"
LOG_FILE="$DATA_DIR/server.log"
CAPTURE_FILE="$DATA_DIR/capture.jsonl"
CONFIG_FILE="$ROOT/extension/js/stealth-config.js"

is_lab_server_pid() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [[ -r "/proc/$pid/cmdline" ]] || return 1
  tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "server/index.js" || return 1
  [[ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)" == "$ROOT" ]] || return 1
  return 0
}

# 1) Sunucuyu pid dosyasındaki süreçten durdur (yabancı sürece dokunma).
if [[ -f "$PID_FILE" ]]; then
  PID="$(tr -d '[:space:]' < "$PID_FILE" || true)"
  if is_lab_server_pid "$PID"; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 "$PID" 2>/dev/null; then
      kill -9 "$PID" 2>/dev/null || true
      sleep 0.1
    fi
    echo "Sunucu durduruldu (pid $PID)."
  elif [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "UYARI: pid $PID çalışıyor ancak bu lab sunucusu gibi görünmüyor; dokunulmadı."
  else
    echo "Sunucu zaten çalışmıyor (bayat pid dosyası)."
  fi
else
  echo "Sunucu pid dosyası yok; çalışan lab sunucusu yok."
fi

# 2) Çalışma zamanı dosyalarını sil ve raporla.
removed_any=0
for f in "$PID_FILE" "$LOG_FILE" "$CAPTURE_FILE"; do
  if [[ -e "$f" ]]; then
    rm -f -- "$f"
    echo "Silindi: ${f#"$ROOT"/}"
    removed_any=1
  fi
done
if [[ "$removed_any" == "0" ]]; then
  echo "Silinecek çalışma zamanı dosyası bulunamadı."
fi

# 3) Eklenti yapılandırmasını yer tutucuya geri döndür.
cat > "$CONFIG_FILE" <<'EOF'
// OSINT / Pentest Lab — stealth yapılandırması.
// LAB / PENTEST ARTEFAKTI. token, setup.sh tarafından LAB_RELAY_TOKEN env'inden yazılır.
window.__LAB_CONFIG__ = {relayUrl:"http://127.0.0.1:8787", token:"<LAB_RELAY_TOKEN>", enabled:true, jitterMs:[200,1500], allowlist:[]};
EOF
echo "Geri yüklendi: extension/js/stealth-config.js (token yer tutucusu)."

cat <<'EOF'

✔ Temizlik tamam.
Manuel adımlar (lab dizini dışına betik dokunmaz):
  - Chrome'da chrome://extensions → "Lab Helper" eklentisini kaldırın (Remove).
  - Lab profilinden indirilen JSON/CSV dışa aktarımlarını silin.
EOF
