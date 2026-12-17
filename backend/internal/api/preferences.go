package api

import (
	"encoding/json"
	"net/http"
	"time"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/clause"
)

// GetPreferences handles GET /api/preferences — the user's stored UI prefs,
// or an empty object when none were saved yet.
func (s *Server) GetPreferences(c *gin.Context) {
	var p models.UserPreference
	if err := s.db.Where("owner_id = ?", userID(c)).First(&p).Error; err != nil {
		respond(c, http.StatusOK, gin.H{"data": gin.H{}})
		return
	}
	respond(c, http.StatusOK, p)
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
