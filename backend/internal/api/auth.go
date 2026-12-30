package api

import (
	"net/http"
	"strings"

	"documentos/backend/internal/config"
	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
	tapugin "github.com/timsgarage/tapu/sdk/go/gin"
)

// newTapuMiddleware builds the Tapu JWT middleware from config. When no
// TAPU_ISSUER_URL is configured the SDK's DevMode is used (any bearer token
// accepted, fixed dev claims) — the SDK itself refuses dev mode when
// APP_ENV=production.
func newTapuMiddleware(cfg *config.Config) (*tapugin.Middleware, error) {
	return tapugin.NewMiddleware(tapugin.Config{
		IssuerURL: cfg.TapuIssuerURL,
		Audience:  cfg.TapuAudience,
		DevMode:   cfg.TapuDevMode,
	})
}

// wsTokenFromQuery lifts ?token= into the Authorization header so the
// WebSocket endpoint (which cannot set headers from the browser API) can use
// the same bearer middleware.
func wsTokenFromQuery() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetHeader("Authorization") == "" {
			if t := strings.TrimSpace(c.Query("token")); t != "" {
				c.Request.Header.Set("Authorization", "Bearer "+t)
			}
		}
		c.Next()
	}
}

// Me handles GET /api/auth/me (requires auth): returns the verified Tapu claims.
func (s *Server) Me(c *gin.Context) {
	claims, ok := tapugin.ClaimsFromContext(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "not authenticated")
		return
	}
	respond(c, http.StatusOK, gin.H{
		"sub":      claims.Subject,
		"username": claims.Username,
		"scope":    claims.Scope,
		"issuer":   claims.Issuer,
	})
}

// userID returns the Tapu user subject (JWT sub) of the authenticated caller.
func userID(c *gin.Context) string {
	sub, _ := tapugin.SubjectFromContext(c)
	return sub
}

// ownedDocument loads a document only if it belongs to the current Tapu user.
func (s *Server) ownedDocument(c *gin.Context, id uint64) (models.Document, bool) {
	var doc models.Document
	if err := s.db.Where("id = ? AND owner_id = ?", id, userID(c)).First(&doc).Error; err != nil {
		fail(c, http.StatusNotFound, "document not found")
		return doc, false
	}
	return doc, true
}

// ownedDocID parses the :id path param and verifies the document belongs to
// the current user, writing 400/404 on failure. Handlers that need only the
// document ID (not the row) use this instead of parseID + ownedDocument.
func (s *Server) ownedDocID(c *gin.Context) (uint64, bool) {
	id, ok := parseID(c, "id")
	if !ok {
		return 0, false
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return 0, false
	}
	return id, true
}
