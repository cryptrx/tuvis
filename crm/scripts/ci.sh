#!/usr/bin/env bash
# Yerel CI: format kontrolü + vet + test + derleme + duman testi
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "== gofmt =="
unformatted="$(gofmt -l .)"
if [[ -n "$unformatted" ]]; then echo "biçimlendirilmemiş dosyalar:"; echo "$unformatted"; exit 1; fi

echo "== go vet =="
go vet ./...

echo "== go test =="
go test ./... -count=1

echo "== build =="
go build -o bin/crm ./cmd/crm

echo "== smoke =="
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
CRM_TOKEN="ci-token" ./bin/crm -addr 127.0.0.1:8811 -db "$TMP/crm.db" >"$TMP/crm.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$TMP"' EXIT
for _ in $(seq 1 50); do curl -s --noproxy '*' -m 1 http://127.0.0.1:8811/api/health | grep -q '"ok":true' && break; sleep 0.1; done
curl -s --noproxy '*' http://127.0.0.1:8811/api/health | grep -q '"ok":true'
curl -s --noproxy '*' -o /dev/null -w "%{http_code}" http://127.0.0.1:8811/api/contacts | grep -q '^401$'
curl -s --noproxy '*' -X POST http://127.0.0.1:8811/api/seed -H 'X-CRM-Token: ci-token' -H 'content-type: application/json' -d '{}' | grep -q '"seeded":true'
curl -s --noproxy '*' http://127.0.0.1:8811/api/dashboard -H 'X-CRM-Token: ci-token' | grep -q '"kpi"'
echo "✔ CI tamam (go vet + test + build + smoke)"
