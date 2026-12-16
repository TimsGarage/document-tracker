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
	positionMaxZoom = 10
)

// GetPosition handles GET /api/documents/:id/position — the saved reading
// position of the current user in this document, or 404 when never saved.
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
		fail(c, http.StatusNotFound, "no saved position")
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
// position. Clients send the deepest scroll offset reached in the session.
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
	err := s.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "owner_id"}, {Name: "doc_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"scroll_top", "scroll_left", "zoom", "updated_at"}),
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
