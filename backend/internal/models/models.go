package models

import (
	"encoding/json"
	"time"
)

// Folder is a (possibly nested) container for documents. OwnerID is the
// Tapu user subject (JWT `sub`) of the creator; every resource is private
// to its owner and anonymous requests never reach the handlers.
type Folder struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	Name      string    `gorm:"size:200;not null" json:"name"`
	ParentID  *uint64   `gorm:"index" json:"parentId"`
	OwnerID   string    `gorm:"size:64;not null;index" json:"ownerId"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Tag is a label that can be attached to many documents. Names are unique
// per owner, not globally.
type Tag struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	Name      string    `gorm:"size:100;not null;uniqueIndex:idx_tag_owner_name" json:"name"`
	Color     string    `gorm:"size:32;not null;default:#6366f1" json:"color"`
	OwnerID   string    `gorm:"size:64;not null;uniqueIndex:idx_tag_owner_name" json:"ownerId"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Document is an uploaded PDF stored on disk under DataDir/pdfs.
type Document struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	Title     string    `gorm:"size:500;not null" json:"title"`
	FileName  string    `gorm:"size:200;not null" json:"fileName"` // stored file name on disk
	Size      int64     `json:"size"`
	FolderID  *uint64   `gorm:"index" json:"folderId"`
	OwnerID   string    `gorm:"size:64;not null;index" json:"ownerId"`
	Tags      []Tag     `gorm:"many2many:document_tags;" json:"tags"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// DocumentPosition is a user's saved reading position in a document (scroll
// offsets + zoom), so reopening a document — possibly on another device —
// resumes where the user left off. One row per (owner, document). Positions are
// only written on save (never broadcast), so two devices viewing the same
// document live can each scroll independently.
type DocumentPosition struct {
	OwnerID    string    `gorm:"size:64;primaryKey" json:"-"`
	DocID      uint64    `gorm:"primaryKey" json:"docId"`
	ScrollTop  float64   `json:"scrollTop"`
	ScrollLeft float64   `json:"scrollLeft"`
	Zoom       float64   `json:"zoom"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// UserPreference stores an arbitrary JSON blob of per-user UI preferences
// (pen settings etc.) so they follow the user across devices. One row per owner.
type UserPreference struct {
	OwnerID   string          `gorm:"size:64;primaryKey" json:"-"`
	Data      json.RawMessage `gorm:"type:text;not null" json:"data"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

// DocumentPage holds the extracted text of one page (for full-text search).
// Pages with (near-)empty text are flagged Scanned — candidates for OCR.
type DocumentPage struct {
	DocID   uint64 `gorm:"primaryKey" json:"-"`
	Page    int    `gorm:"primaryKey" json:"page"` // 1-based
	Text    string `gorm:"type:text" json:"text"`
	Scanned bool   `json:"scanned"` // no text layer — OCR candidate
}

// Annotation kinds stored in Annotation.Kind.
const (
	KindStroke    = "stroke"
	KindHighlight = "highlight"
	KindText      = "text"
)

// Annotation is a single collaborative op on a document. The ID is generated
// by the client that created the op; the server is authoritative for
// UpdatedAt (used for last-write-wins conflict resolution on clients).
// Coordinates inside Data are PDF user-space points (origin bottom-left).
type Annotation struct {
	ID        string          `gorm:"primaryKey;size:64" json:"id"`
	DocID     uint64          `gorm:"not null;index" json:"docId"`
	Kind      string          `gorm:"size:32;not null" json:"kind"`
	Page      int             `gorm:"not null;default:0" json:"page"` // 1-based
	Data      json.RawMessage `gorm:"type:text;not null" json:"data"`
	ClientID  string          `gorm:"size:64" json:"clientId,omitempty"`
	OwnerID   string          `gorm:"size:64;not null;index" json:"ownerId"` // tapu user who created the edit
	UpdatedAt time.Time       `gorm:"not null;index" json:"updatedAt"`
	CreatedAt time.Time       `json:"createdAt"`
}

// ValidKind reports whether kind is a supported annotation kind.
func ValidKind(kind string) bool {
	switch kind {
	case KindStroke, KindHighlight, KindText:
		return true
	}
	return false
}
