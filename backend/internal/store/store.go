package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"documentos/backend/internal/config"
	"documentos/backend/internal/models"

	"github.com/glebarez/sqlite"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

// Store wraps the gorm DB handle plus config.
type Store struct {
	DB  *gorm.DB
	Cfg *config.Config
}

// Open creates/opens the database and runs migrations.
func Open(cfg *config.Config) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(cfg.DataDir, "pdfs"), 0o755); err != nil {
		return nil, fmt.Errorf("create data dir %s: %w (the container runs as non-root; check that the mounted volume is writable by it)",
			filepath.Join(cfg.DataDir, "pdfs"), err)
	}

	dsn := cfg.DatabaseURL
	var dialector gorm.Dialector
	switch cfg.DBDriver {
	case "postgres":
		if dsn == "" {
			return nil, errors.New("DB_DRIVER=postgres requires DATABASE_URL")
		}
		dialector = postgres.Open(dsn)
	case "sqlite", "":
		if dsn == "" {
			dsn = filepath.Join(cfg.DataDir, "documentos.db")
		}
		dialector = sqlite.Open(dsn)
	default:
		return nil, fmt.Errorf("unsupported DB_DRIVER %q (want sqlite or postgres)", cfg.DBDriver)
	}

	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Warn)})
	if err != nil {
		return nil, fmt.Errorf("open db: %w", err)
	}
	if err := db.AutoMigrate(&models.Folder{}, &models.Tag{}, &models.Document{}, &models.Annotation{}, &models.DocumentPosition{}, &models.UserPreference{}, &models.DocumentPage{}); err != nil {
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return &Store{DB: db, Cfg: cfg}, nil
}

// PDFPath returns the on-disk path for a stored file name.
func (s *Store) PDFPath(storedName string) string {
	return filepath.Join(s.Cfg.DataDir, "pdfs", storedName)
}

// ValidateAnnotation checks an annotation op received from a client.
func ValidateAnnotation(a *models.Annotation) error {
	if a.ID == "" {
		return errors.New("annotation id is required")
	}
	if !models.ValidKind(a.Kind) {
		return fmt.Errorf("invalid annotation kind %q", a.Kind)
	}
	if a.Page < 1 {
		return errors.New("page must be >= 1")
	}
	if len(a.Data) == 0 || !json.Valid(a.Data) {
		return errors.New("data must be a valid JSON value")
	}
	return nil
}

// UpsertAnnotation inserts or replaces an annotation (server sets DocID and
// UpdatedAt before calling).
func (s *Store) UpsertAnnotation(a *models.Annotation) error {
	return s.DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "id"}},
		DoUpdates: clause.AssignmentColumns([]string{"doc_id", "kind", "page", "data", "client_id", "owner_id", "updated_at"}),
	}).Create(a).Error
}

// ListAnnotations returns all annotations for a document, oldest first.
// Rows that fail to scan or hold invalid JSON are skipped (and logged)
// instead of failing the whole query: one poison row must never take down
// a document's annotation load — that silently zeroed every client's ops.
func (s *Store) ListAnnotations(docID uint64) ([]models.Annotation, error) {
	var out []models.Annotation
	err := s.DB.Where("doc_id = ?", docID).Order("updated_at asc, created_at asc").Find(&out).Error
	if err != nil {
		// Bulk scan failed (e.g. a legacy row whose column type the model
		// cannot scan). Fall back to row-by-row so the bad row is skipped
		// rather than poisoning every read of this document.
		log.Printf("ListAnnotations doc %d: bulk scan failed (%v); scanning row-by-row", docID, err)
		var ids []string
		if err2 := s.DB.Model(&models.Annotation{}).Where("doc_id = ?", docID).
			Order("updated_at asc, created_at asc").Pluck("id", &ids).Error; err2 != nil {
			return nil, err
		}
		out = nil
		for _, id := range ids {
			var a models.Annotation
			if err3 := s.DB.Where("id = ?", id).First(&a).Error; err3 != nil {
				log.Printf("ListAnnotations doc %d: skipping unscannable annotation %s: %v", docID, id, err3)
				continue
			}
			out = append(out, a)
		}
	}
	// Filter rows whose data column holds invalid JSON (e.g. NaN coordinates
	// from a historical bug): json.Marshal of the WS snapshot would fail on
	// them and silently drop the entire snapshot.
	valid := out[:0]
	for _, a := range out {
		if !json.Valid(a.Data) {
			log.Printf("ListAnnotations doc %d: skipping annotation %s with invalid JSON data", docID, a.ID)
			continue
		}
		valid = append(valid, a)
	}
	return valid, nil
}

// DeleteAnnotation removes one annotation of a document.
func (s *Store) DeleteAnnotation(docID uint64, id string) (bool, error) {
	res := s.DB.Where("doc_id = ? AND id = ?", docID, id).Delete(&models.Annotation{})
	return res.RowsAffected > 0, res.Error
}
