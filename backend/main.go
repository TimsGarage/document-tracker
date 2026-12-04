package main

import (
	"log"
	"net/http"

	"documentos/backend/internal/api"
	"documentos/backend/internal/config"
	"documentos/backend/internal/store"
)

func main() {
	cfg := config.Load()
	st, err := store.Open(cfg)
	if err != nil {
		log.Fatalf("failed to open store: %v", err)
	}
	srv := api.NewServer(cfg, st)
	log.Printf("documentos backend listening on :%s (data dir: %s, db: %s)", cfg.Port, cfg.DataDir, cfg.DBDriver)
	if err := http.ListenAndServe(":"+cfg.Port, srv.Router()); err != nil {
		log.Fatalf("server error: %v", err)
	}
}
