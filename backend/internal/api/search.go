package api

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"documentos/backend/internal/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/clause"
)

// ---------- full-text search ----------

// SearchHit is one result: a document title match, a page text match, or an
// annotation (text note) match.
type SearchHit struct {
	Kind    string `json:"kind"` // "document" | "page" | "annotation"
	DocID   uint64 `json:"docId"`
	Title   string `json:"title"`
	Page    int    `json:"page,omitempty"`
	OpID    string `json:"opId,omitempty"`
	Snippet string `json:"snippet"`
}

// Search handles GET /api/search?q= — owner-scoped full-text search over
// document titles, extracted page text, and text annotations.
func (s *Server) Search(c *gin.Context) {
	q := strings.TrimSpace(c.Query("q"))
	if q == "" {
		respond(c, http.StatusOK, gin.H{"hits": []SearchHit{}})
		return
	}
	uid := userID(c)
	// escape SQL LIKE wildcards in the user query
	esc := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
	like := "%" + esc + "%"
	hits := []SearchHit{}

	// document titles
	var docs []models.Document
	s.db.Where("owner_id = ? AND title LIKE ? ESCAPE '\\'", uid, like).Limit(50).Find(&docs)
	for _, d := range docs {
		hits = append(hits, SearchHit{Kind: "document", DocID: d.ID, Title: d.Title, Snippet: d.Title})
	}

	// page text
	type pageRow struct {
		DocID uint64
		Page  int
		Text  string
	}
	var pages []pageRow
	s.db.Table("document_pages dp").
		Joins("JOIN documents d ON d.id = dp.doc_id AND d.owner_id = ?", uid).
		Where("dp.text LIKE ? ESCAPE '\\'", like).
		Select("dp.doc_id, dp.page, substr(dp.text, 1, 400) as text").
		Limit(100).
		Scan(&pages)
	docTitles := map[uint64]string{}
	for _, p := range pages {
		if _, ok := docTitles[p.DocID]; !ok {
			var d models.Document
			if err := s.db.Select("title").First(&d, p.DocID).Error; err == nil {
				docTitles[p.DocID] = d.Title
			}
		}
		hits = append(hits, SearchHit{
			Kind: "page", DocID: p.DocID, Title: docTitles[p.DocID], Page: p.Page,
			Snippet: strings.TrimSpace(p.Text),
		})
	}

	// text annotations
	type annRow struct {
		DocID uint64
		Page  int
		ID    string
		Data  string
	}
	var anns []annRow
	s.db.Table("annotations a").
		Joins("JOIN documents d ON d.id = a.doc_id AND d.owner_id = ?", uid).
		Where("a.kind = ? AND a.data LIKE ? ESCAPE '\\'", models.KindText, like).
		Select("a.doc_id, a.page, a.id, substr(a.data, 1, 400) as data").
		Limit(50).
		Scan(&anns)
	for _, a := range anns {
		if _, ok := docTitles[a.DocID]; !ok {
			var d models.Document
			if err := s.db.Select("title").First(&d, a.DocID).Error; err == nil {
				docTitles[a.DocID] = d.Title
			}
		}
		hits = append(hits, SearchHit{
			Kind: "annotation", DocID: a.DocID, Title: docTitles[a.DocID], Page: a.Page, OpID: a.ID,
			Snippet: strings.TrimSpace(a.Data),
		})
	}

	respond(c, http.StatusOK, gin.H{"hits": hits})
}

// ---------- page text (upload-time extraction / OCR updates) ----------

// SaveDocumentText handles PUT /api/documents/:id/text with body
// {"pages": [{"page": 1, "text": "...", "scanned": false}, ...]}.
func (s *Server) SaveDocumentText(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	var in struct {
		Pages []struct {
			Page    int    `json:"page"`
			Text    string `json:"text"`
			Scanned bool   `json:"scanned"`
		} `json:"pages"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid body: "+err.Error())
		return
	}
	for _, p := range in.Pages {
		if p.Page < 1 {
			continue
		}
		row := models.DocumentPage{DocID: id, Page: p.Page, Text: p.Text, Scanned: p.Scanned}
		// upsert on the composite key (doc_id, page)
		s.db.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "doc_id"}, {Name: "page"}},
			DoUpdates: clause.AssignmentColumns([]string{"text", "scanned"}),
		}).Create(&row)
	}
	respond(c, http.StatusOK, gin.H{"saved": len(in.Pages)})
}

// ---------- thumbnail ----------

func (s *Server) thumbPath(id uint64) string {
	return filepath.Join(s.cfg.DataDir, "thumbs", strconv.FormatUint(id, 10)+".png")
}

// SaveThumbnail handles POST /api/documents/:id/thumb (image/png body).
func (s *Server) SaveThumbnail(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 8<<20))
	if err != nil || len(body) == 0 {
		fail(c, http.StatusBadRequest, "empty or oversized body")
		return
	}
	if err := os.MkdirAll(filepath.Join(s.cfg.DataDir, "thumbs"), 0o755); err != nil {
		fail(c, http.StatusInternalServerError, "mkdir thumbs: "+err.Error())
		return
	}
	if err := os.WriteFile(s.thumbPath(id), body, 0o644); err != nil {
		fail(c, http.StatusInternalServerError, "write thumb: "+err.Error())
		return
	}
	c.Status(http.StatusNoContent)
}

// GetThumbnail handles GET /api/documents/:id/thumb.
func (s *Server) GetThumbnail(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	if _, ok := s.ownedDocument(c, id); !ok {
		return
	}
	path := s.thumbPath(id)
	if _, err := os.Stat(path); err != nil {
		// The document exists but the optional preview does not (yet).
		// Answer 204 No Content instead of 404: a missing thumbnail is not
		// an error, and 404s here flooded the logs for every document
		// without a preview. The web client treats 204 as "no image" and
		// generates + uploads a thumbnail on demand, exactly as before.
		c.Status(http.StatusNoContent)
		return
	}
	c.Header("Cache-Control", "public, max-age=3600")
	c.File(path)
}
