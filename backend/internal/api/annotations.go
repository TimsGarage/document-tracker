package api

import (
	"net/http"
	"time"

	"documentos/backend/internal/models"
	"documentos/backend/internal/store"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// ListAnnotations handles GET /api/documents/:id/annotations (REST snapshot;
// live sync normally happens over the WebSocket).
func (s *Server) ListAnnotations(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	ops, err := s.st.ListAnnotations(id)
	if err != nil {
		fail(c, http.StatusInternalServerError, "failed to list annotations")
		return
	}
	if ops == nil {
		ops = []models.Annotation{}
	}
	respond(c, http.StatusOK, ops)
}

// UpsertAnnotations handles PUT /api/documents/:id/annotations with a JSON
// array of annotation ops. The server stamps docId and updatedAt.
func (s *Server) UpsertAnnotations(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	var ops []models.Annotation
	if err := c.ShouldBindJSON(&ops); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body: expected an array of annotations")
		return
	}
	now := time.Now().UTC()
	for i := range ops {
		if ops[i].ID == "" {
			ops[i].ID = uuid.NewString()
		}
		if err := store.ValidateAnnotation(&ops[i]); err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		ops[i].DocID = id
		ops[i].OwnerID = userID(c)
		ops[i].UpdatedAt = now
		if err := s.st.UpsertAnnotation(&ops[i]); err != nil {
			fail(c, http.StatusInternalServerError, "failed to persist annotation")
			return
		}
	}
	respond(c, http.StatusOK, ops)
}

// DeleteAnnotation handles DELETE /api/documents/:id/annotations/:annotationId
func (s *Server) DeleteAnnotation(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	annID := c.Param("annotationId")
	if annID == "" {
		fail(c, http.StatusBadRequest, "annotationId is required")
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	deleted, err := s.st.DeleteAnnotation(id, annID)
	if err != nil {
		fail(c, http.StatusInternalServerError, "failed to delete annotation")
		return
	}
	if !deleted {
		fail(c, http.StatusNotFound, "annotation not found")
		return
	}
	c.Status(http.StatusNoContent)
}
