# Local development for Documentos.
# Auth: with TAPU_ISSUER_URL unset, backend + frontend run in Tapu SDK dev mode.

BACKEND_PORT ?= 8080
FRONTEND_PORT ?= 5173
DATA_DIR ?= ./backend/data

export TAPU_DEV_MODE ?= true

.PHONY: help dev dev-backend dev-frontend install test test-backend test-frontend check clean docker-up docker-down docker-example build-images fmt

BACKEND_IMAGE ?= documentos-backend:latest
FRONTEND_IMAGE ?= documentos-frontend:latest

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## Install frontend dependencies
	cd frontend && npm install

dev: ## Run backend + frontend together (Ctrl-C stops both)
	@$(MAKE) dev-backend & $(MAKE) dev-frontend; wait

dev-backend: ## Run the Go backend (dev mode, sqlite in $(DATA_DIR))
	cd backend && DATA_DIR=$(DATA_DIR) PORT=$(BACKEND_PORT) go run .

dev-frontend: ## Run the SvelteKit dev server
	cd frontend && npm run dev -- --port $(FRONTEND_PORT)

test: test-backend test-frontend ## Run all tests

test-backend: ## Go tests
	cd backend && go test ./...

test-frontend: ## Vitest unit tests
	cd frontend && npm test

check: ## Type checks (go vet + svelte-check)
	cd backend && go vet ./...
	cd frontend && npm run check

fmt: ## Format backend (gofmt) and frontend (prettier)
	cd backend && gofmt -w .
	cd frontend && npx prettier --write .

docker-up: ## Run the full stack with docker compose (dev mode by default)
	docker compose up --build

docker-down: ## Stop the docker compose stack
	docker compose down

docker-example: ## Run the example production-style compose file
	docker compose -f docker-compose.example.yml up --build

build-images: ## Build the backend and frontend docker images
	docker build -t $(BACKEND_IMAGE) ./backend
	docker build -t $(FRONTEND_IMAGE) ./frontend

clean: ## Remove local dev data (backend/data) and frontend build artifacts
	rm -rf $(DATA_DIR) frontend/build frontend/.svelte-kit
