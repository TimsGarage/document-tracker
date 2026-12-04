package api

import (
	"net/http"
	"strings"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
)

// ListTags handles GET /api/tags
func (s *Server) ListTags(c *gin.Context) {
	var tags []models.Tag
	if err := s.db.Where("owner_id = ?", userID(c)).Order("name asc").Find(&tags).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to list tags")
		return
	}
	if tags == nil {
		tags = []models.Tag{}
	}
	respond(c, http.StatusOK, tags)
}

type tagInput struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

// CreateTag handles POST /api/tags
func (s *Server) CreateTag(c *gin.Context) {
	var in tagInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body")
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		fail(c, http.StatusBadRequest, "name must not be empty")
		return
	}
	if in.Color == "" {
		in.Color = "#6366f1"
	}
	uid := userID(c)
	var existing models.Tag
	if err := s.db.Where("name = ? AND owner_id = ?", in.Name, uid).First(&existing).Error; err == nil {
		fail(c, http.StatusConflict, "a tag with this name already exists")
		return
	}
	tag := models.Tag{Name: in.Name, Color: in.Color, OwnerID: uid}
	if err := s.db.Create(&tag).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to create tag")
		return
	}
	respond(c, http.StatusCreated, tag)
}

type updateTagInput struct {
	Name  *string `json:"name"`
	Color *string `json:"color"`
}

// UpdateTag handles PATCH /api/tags/:id
func (s *Server) UpdateTag(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	var in updateTagInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body")
		return
	}
	var tag models.Tag
	if err := s.db.Where("id = ? AND owner_id = ?", id, userID(c)).First(&tag).Error; err != nil {
		fail(c, http.StatusNotFound, "tag not found")
		return
	}
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		if name == "" {
			fail(c, http.StatusBadRequest, "name must not be empty")
			return
		}
		var dup models.Tag
		if err := s.db.Where("name = ? AND owner_id = ? AND id <> ?", name, userID(c), id).First(&dup).Error; err == nil {
			fail(c, http.StatusConflict, "a tag with this name already exists")
			return
		}
		tag.Name = name
	}
	if in.Color != nil && *in.Color != "" {
		tag.Color = *in.Color
	}
	if err := s.db.Save(&tag).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to update tag")
		return
	}
	respond(c, http.StatusOK, tag)
}

// DeleteTag handles DELETE /api/tags/:id (also removes all doc associations).
func (s *Server) DeleteTag(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	var tag models.Tag
	if err := s.db.Where("id = ? AND owner_id = ?", id, userID(c)).First(&tag).Error; err != nil {
		fail(c, http.StatusNotFound, "tag not found")
		return
	}
	s.db.Exec("DELETE FROM document_tags WHERE tag_id = ?", id)
	if err := s.db.Delete(&tag).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to delete tag")
		return
	}
	respond(c, http.StatusOK, gin.H{"deleted": id})
}
