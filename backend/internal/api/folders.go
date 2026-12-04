package api

import (
	"net/http"
	"strings"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
)

// ListFolders returns a flat list of all folders (the client builds the tree).
func (s *Server) ListFolders(c *gin.Context) {
	var folders []models.Folder
	if err := s.db.Where("owner_id = ?", userID(c)).Order("name asc").Find(&folders).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to list folders")
		return
	}
	if folders == nil {
		folders = []models.Folder{}
	}
	respond(c, http.StatusOK, folders)
}

type folderInput struct {
	Name     string  `json:"name"`
	ParentID *uint64 `json:"parentId"` // nil = root; 0 = root
}

// CreateFolder handles POST /api/folders
func (s *Server) CreateFolder(c *gin.Context) {
	var in folderInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body")
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		fail(c, http.StatusBadRequest, "name must not be empty")
		return
	}
	if in.ParentID != nil && *in.ParentID == 0 {
		in.ParentID = nil
	}
	if in.ParentID != nil {
		var parent models.Folder
		if err := s.db.Where("id = ? AND owner_id = ?", *in.ParentID, userID(c)).First(&parent).Error; err != nil {
			fail(c, http.StatusBadRequest, "parent folder not found")
			return
		}
	}
	f := models.Folder{Name: in.Name, ParentID: in.ParentID, OwnerID: userID(c)}
	if err := s.db.Create(&f).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to create folder")
		return
	}
	respond(c, http.StatusCreated, f)
}

type updateFolderInput struct {
	Name     *string `json:"name"`
	ParentID *uint64 `json:"parentId"` // nil = no change; 0 = move to root
}

// UpdateFolder handles PATCH /api/folders/:id
func (s *Server) UpdateFolder(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	var in updateFolderInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body")
		return
	}
	var f models.Folder
	if err := s.db.Where("id = ? AND owner_id = ?", id, userID(c)).First(&f).Error; err != nil {
		fail(c, http.StatusNotFound, "folder not found")
		return
	}
	if in.Name != nil {
		if strings.TrimSpace(*in.Name) == "" {
			fail(c, http.StatusBadRequest, "name must not be empty")
			return
		}
		f.Name = strings.TrimSpace(*in.Name)
	}
	if in.ParentID != nil {
		var newParent *uint64
		if *in.ParentID != 0 {
			if *in.ParentID == id {
				fail(c, http.StatusConflict, "a folder cannot be its own parent")
				return
			}
			// walk up from the proposed parent to reject cycles
			cur := *in.ParentID
			for {
				if cur == id {
					fail(c, http.StatusConflict, "cannot move a folder into its own descendant")
					return
				}
				var p models.Folder
				if err := s.db.Where("id = ? AND owner_id = ?", cur, userID(c)).First(&p).Error; err != nil {
					fail(c, http.StatusBadRequest, "parent folder not found")
					return
				}
				if p.ParentID == nil {
					break
				}
				cur = *p.ParentID
			}
			newParent = in.ParentID
		}
		f.ParentID = newParent
	}
	if err := s.db.Save(&f).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to update folder")
		return
	}
	respond(c, http.StatusOK, f)
}

// DeleteFolder handles DELETE /api/folders/:id.
// Children are re-parented to the deleted folder's parent; documents in it
// become unfiled.
func (s *Server) DeleteFolder(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	var f models.Folder
	if err := s.db.Where("id = ? AND owner_id = ?", id, userID(c)).First(&f).Error; err != nil {
		fail(c, http.StatusNotFound, "folder not found")
		return
	}
	uid := userID(c)
	s.db.Model(&models.Folder{}).Where("parent_id = ? AND owner_id = ?", id, uid).Update("parent_id", f.ParentID)
	s.db.Model(&models.Document{}).Where("folder_id = ? AND owner_id = ?", id, uid).Update("folder_id", nil)
	if err := s.db.Delete(&f).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to delete folder")
		return
	}
	respond(c, http.StatusOK, gin.H{"deleted": id})
}
