package api

import (
	"net/http"
	"time"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/clause"
)

// position limits mirroring the client zoom clamp; stored values are sanitized.
const (
	positionMaxTop  = 1 << 24 // 16M px, far beyond any real document
	positionMaxZoom = 4       // matches the client zoom clamp (ZOOM_MAX)
)

// GetPosition handles GET /api/documents/:id/position — the saved reading
// position of the current user in this document, or 204 when never saved.
func (s *Server) GetPosition(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	var p models.DocumentPosition
	if err := s.db.Where("owner_id = ? AND doc_id = ?", userID(c), id).First(&p).Error; err != nil {
		// The document exists but no position was ever saved — not an error.
		// 204 (not 404) keeps first-open-of-every-document out of the error
		// logs; the client maps 204 to "no position" (api.ts request()).
		// Ownership failures above still answer 404.
		c.Status(http.StatusNoContent)
		return
	}
	respond(c, http.StatusOK, p)
}

type savePositionInput struct {
	ScrollTop  float64 `json:"scrollTop"`
	ScrollLeft float64 `json:"scrollLeft"`
	Zoom       float64 `json:"zoom"`
}

// SavePosition handles PUT /api/documents/:id/position — upserts the reading
// position. Last writer wins: the saved position is wherever the last device
// was when it saved (idle save or on leave), so scrolling back up and leaving
// persists that higher position instead of an old maximum.
func (s *Server) SavePosition(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	var in savePositionInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid body: "+err.Error())
		return
	}
	zoom := in.Zoom
	if zoom <= 0 || zoom > positionMaxZoom {
		zoom = 1
	}
	p := models.DocumentPosition{
		OwnerID:    userID(c),
		DocID:      id,
		ScrollTop:  clampFloat(in.ScrollTop, 0, positionMaxTop),
		ScrollLeft: clampFloat(in.ScrollLeft, 0, positionMaxTop),
		Zoom:       zoom,
		UpdatedAt:  time.Now(),
	}
	// last writer wins: always take the incoming position (dialect-neutral)
	updates := clause.Set{
		{Column: clause.Column{Name: "scroll_top"}, Value: clause.Expr{SQL: "excluded.scroll_top"}},
		{Column: clause.Column{Name: "scroll_left"}, Value: clause.Expr{SQL: "excluded.scroll_left"}},
		{Column: clause.Column{Name: "zoom"}, Value: clause.Expr{SQL: "excluded.zoom"}},
		{Column: clause.Column{Name: "updated_at"}, Value: clause.Expr{SQL: "excluded.updated_at"}},
	}
	err := s.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "owner_id"}, {Name: "doc_id"}},
		DoUpdates: updates,
	}).Create(&p).Error
	if err != nil {
		fail(c, http.StatusInternalServerError, "failed to save position")
		return
	}
	respond(c, http.StatusOK, p)
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
