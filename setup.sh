#!/usr/bin/env bash
# OSINT / Pentest Lab — tek komutla kurulum (LAB / PENTEST ARTEFAKTI).
# Yalnızca 127.0.0.1 üzerinde çalışır; harici bağımlılık veya ağ erişimi yoktur.
#
# Ortam değişkenleri:
#   LAB_PORT          Relay portu (varsayılan: 8787)
#   LAB_RELAY_TOKEN   Eklenti -> relay Bearer token'ı (yoksa rastgele üretilir)
#   LAB_PANEL_TOKEN   /admin panel token'ı (yoksa rastgele üretilir)
#   CDP_URL           Chrome uzak hata ayıklama uç noktası (varsayılan: http://127.0.0.1:9222)
set -euo pipefail

EXPECTED_ROOT="/home/x/tuvis-osint-lab"
SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "$SCRIPT_DIR" != "$EXPECTED_ROOT" ]]; then
  echo "HATA: Bu betik yalnızca $EXPECTED_ROOT içinden çalıştırılmalı (şu an: $SCRIPT_DIR)." >&2
  exit 1
fi
ROOT="$EXPECTED_ROOT"
cd "$ROOT"

PORT="${LAB_PORT:-8787}"
CDP_URL="${CDP_URL:-http://127.0.0.1:9222}"
CDP_URL="${CDP_URL%/}"

DATA_DIR="$ROOT/server/data"
CONFIG_FILE="$ROOT/extension/js/stealth-config.js"
LOG_FILE="$DATA_DIR/server.log"
PID_FILE="$DATA_DIR/server.pid"

if [[ ! "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "HATA: LAB_PORT geçersiz: '$PORT' (1-65535 arası olmalı)." >&2
  exit 1
fi

generate_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  elif command -v od >/dev/null 2>&1; then
    od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
  else
    echo "HATA: token üretmek için openssl veya od bulunamadı." >&2
    exit 1
  fi
}

validate_token() {
  local name="$1" value="$2"
  if [[ ! "$value" =~ ^[A-Za-z0-9._~+/=-]+$ ]]; then
    echo "HATA: $name yalnızca [A-Za-z0-9._~+/=-] karakterlerini içerebilir." >&2
    exit 1
  fi
}

RELAY_TOKEN="${LAB_RELAY_TOKEN:-}"
PANEL_TOKEN="${LAB_PANEL_TOKEN:-}"
if [[ -z "$RELAY_TOKEN" ]]; then
  RELAY_TOKEN="$(generate_token)"
else
  validate_token "LAB_RELAY_TOKEN" "$RELAY_TOKEN"
fi
if [[ -z "$PANEL_TOKEN" ]]; then
  PANEL_TOKEN="$(generate_token)"
else
  validate_token "LAB_PANEL_TOKEN" "$PANEL_TOKEN"
fi

# Daha önce bu lab tarafından başlatılmış sunucuyu güvenle durdur.
is_lab_server_pid() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [[ -r "/proc/$pid/cmdline" ]] || return 1
  tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q "server/index.js" || return 1
  [[ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)" == "$ROOT" ]] || return 1
  return 0
}

stop_lab_server() {
  local pid="$1" i
  kill "$pid" 2>/dev/null || true
  for i in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -9 "$pid" 2>/dev/null || true
  sleep 0.1
}

if [[ -f "$PID_FILE" ]]; then
  OLD_PID="$(tr -d '[:space:]' < "$PID_FILE" || true)"
  if is_lab_server_pid "$OLD_PID"; then
    echo "Önceki lab sunucusu durduruluyor (pid $OLD_PID)..."
    stop_lab_server "$OLD_PID"
  fi
  rm -f "$PID_FILE"
fi

# Port başka bir süreç tarafından kullanılıyorsa dokunmadan dur.
if (echo >"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "HATA: 127.0.0.1:$PORT portu başka bir süreç tarafından kullanılıyor; o sürece dokunulmadı." >&2
  echo "      Farklı bir portla deneyin: LAB_PORT=8788 bash setup.sh" >&2
  exit 1
fi

mkdir -p "$DATA_DIR"

# Gerçek token ve relayUrl değerlerini eklenti yapılandırmasına yaz.
cat > "$CONFIG_FILE" <<EOF
// OSINT / Pentest Lab — stealth yapılandırması.
// LAB / PENTEST ARTEFAKTI. token, setup.sh tarafından LAB_RELAY_TOKEN env'inden yazılır.
window.__LAB_CONFIG__ = {relayUrl:"http://127.0.0.1:${PORT}", token:"${RELAY_TOKEN}", enabled:true, jitterMs:[200,1500], allowlist:[]};
EOF

# Sunucuyu arka planda başlat; token'lar komut satırına değil ortama verilir.
LAB_PORT="$PORT" LAB_RELAY_TOKEN="$RELAY_TOKEN" LAB_PANEL_TOKEN="$PANEL_TOKEN" \
  nohup node --input-type=module -e '
import { startServer } from "./server/index.js";
const port = Number(process.env.LAB_PORT);
startServer({
  port,
  token: process.env.LAB_RELAY_TOKEN,
  panelToken: process.env.LAB_PANEL_TOKEN,
}).then(({ port }) => {
  console.log(`Tuvis lab relay dinleniyor: http://127.0.0.1:${port}`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
' >>"$LOG_FILE" 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

HEALTH_URL="http://127.0.0.1:${PORT}/relay/health"
READY=0
for _ in $(seq 1 50); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  if curl -fsS --noproxy '*' --max-time 1 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; then
    READY=1
    break
  fi
  sleep 0.1
done

if [[ "$READY" != "1" ]]; then
  echo "HATA: Relay sunucusu $PORT portunda hazır olmadı. Son günlük:" >&2
  tail -n 20 "$LOG_FILE" >&2 2>/dev/null || true
  if kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
  exit 1
fi

# Chrome CDP ucu erişilebilirse eklenti storage'ına base_url yaz.
BASE_URL="http://127.0.0.1:${PORT}"
STORAGE_STATUS="atlandı (Chrome CDP ucu erişilemiyor)"
if curl -fsS --noproxy '*' --max-time 2 "${CDP_URL}/json/version" >/dev/null 2>&1; then
  if LAB_BASE_URL="$BASE_URL" node "$ROOT/tools/set_storage.mjs" >/dev/null 2>&1; then
    STORAGE_STATUS="ayarlandı (base_url=${BASE_URL})"
  else
    STORAGE_STATUS="denendi ancak başarısız (eklenti hedefi açık mı? Chrome'da Lab Helper yüklü mü?)"
  fi
fi

cat <<EOF

✔ Tuvis OSINT/Pentest Lab kuruldu.
  Relay        : http://127.0.0.1:${PORT}
  Panel        : http://127.0.0.1:${PORT}/admin
  Relay token  : ${RELAY_TOKEN}
  Panel token  : ${PANEL_TOKEN}
  Yapılandırma : ${CONFIG_FILE}
  Günlük / PID : ${LOG_FILE} / ${PID_FILE}
  Chrome storage (base_url): ${STORAGE_STATUS}

Sonraki adımlar:
  1. Chrome'da chrome://extensions → Geliştirici modu → "Load unpacked" → ${ROOT}/extension
  2. Paneli açın: http://127.0.0.1:${PORT}/admin (panel token'ını girin)
  3. Testler: node --test tests/*.test.mjs  ve  node tests/smoke.mjs
  4. Temizlik: bash cleanup.sh
EOF
