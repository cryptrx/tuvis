# Tuvis CRM — kısayollar
.PHONY: build test vet ci run stop e2e fmt

build:
	go build -o bin/crm ./cmd/crm

test:
	go test ./... -count=1

vet:
	go vet ./...

fmt:
	gofmt -w .

ci: vet test build

run: build
	./run.sh

stop:
	./stop.sh

e2e: build
	node e2e/crm-e2e.mjs
