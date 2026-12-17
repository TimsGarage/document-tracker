package api

import (
	"encoding/json"
	"net/http"
	"time"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/clause"
)

// GetPreferences handles GET /api/preferences — always 200 with a consistent
// shape: {"data": <blob>} or {"data": null} when nothing was saved yet.
func (s *Server) GetPreferences(c *gin.Context) {
	var p models.UserPreference
	if err := s.db.Where("owner_id = ?", userID(c)).First(&p).Error; err != nil {
		respond(c, http.StatusOK, gin.H{"data": nil})
		return
	}
	respond(c, http.StatusOK, gin.H{"data": p.Data})
}

// SavePreferences handles PUT /api/preferences — upserts the prefs blob.
func (s *Server) SavePreferences(c *gin.Context) {
	var in struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid body: "+err.Error())
		return
	}
	if !json.Valid(in.Data) || len(in.Data) == 0 {
		fail(c, http.StatusBadRequest, "data must be a valid JSON value")
		return
	}
	if len(in.Data) > 64<<10 {
		fail(c, http.StatusRequestEntityTooLarge, "preferences blob too large (max 64 KiB)")
		return
	}
	p := models.UserPreference{
		OwnerID:   userID(c),
		Data:      in.Data,
		UpdatedAt: time.Now(),
	}
	err := s.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "owner_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"data", "updated_at"}),
	}).Create(&p).Error
	if err != nil {
		fail(c, http.StatusInternalServerError, "failed to save preferences")
		return
	}
	respond(c, http.StatusOK, p)
}
