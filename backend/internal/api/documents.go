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
	"github.com/google/uuid"
)

// UploadDocument handles POST /api/documents (multipart form).
// Fields: file (required PDF), title, folderId, tagIds (comma separated).
func (s *Server) UploadDocument(c *gin.Context) {
	if err := c.Request.ParseMultipartForm(32 << 20); err != nil {
		fail(c, http.StatusBadRequest, "invalid multipart form: "+err.Error())
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		fail(c, http.StatusBadRequest, "missing form file 'file'")
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	if ext != ".pdf" {
		fail(c, http.StatusUnsupportedMediaType, "only PDF files are supported")
		return
	}
	if header.Size > maxUploadBytes {
		fail(c, http.StatusRequestEntityTooLarge, "file exceeds 100 MiB limit")
		return
	}

	title := strings.TrimSpace(c.PostForm("title"))
	if title == "" {
		title = strings.TrimSuffix(header.Filename, filepath.Ext(header.Filename))
	}

	var folderID *uint64
	if raw := strings.TrimSpace(c.PostForm("folderId")); raw != "" {
		fid, err := strconv.ParseUint(raw, 10, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "invalid folderId")
			return
		}
		var f models.Folder
		if err := s.db.Where("id = ? AND owner_id = ?", fid, userID(c)).First(&f).Error; err != nil {
			fail(c, http.StatusBadRequest, "folder not found")
			return
		}
		folderID = &fid
	}

	var tags []models.Tag
	if raw := strings.TrimSpace(c.PostForm("tagIds")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			tid, err := strconv.ParseUint(strings.TrimSpace(part), 10, 64)
			if err != nil {
				fail(c, http.StatusBadRequest, "invalid tagIds")
				return
			}
			var tag models.Tag
			if err := s.db.Where("id = ? AND owner_id = ?", tid, userID(c)).First(&tag).Error; err != nil {
				fail(c, http.StatusBadRequest, "tag not found: "+strconv.FormatUint(tid, 10))
				return
			}
			tags = append(tags, tag)
		}
	}

	stored := uuid.NewString() + ".pdf"
	dst := s.st.PDFPath(stored)
	out, err := os.Create(dst)
	if err != nil {
		fail(c, http.StatusInternalServerError, "failed to store file")
		return
	}
	n, copyErr := io.Copy(out, file)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		os.Remove(dst)
		fail(c, http.StatusInternalServerError, "failed to store file")
		return
	}
	if n > maxUploadBytes {
		os.Remove(dst)
		fail(c, http.StatusRequestEntityTooLarge, "file exceeds 100 MiB limit")
		return
	}

	doc := models.Document{
		Title:    title,
		FileName: stored,
		Size:     n,
		FolderID: folderID,
		OwnerID:  userID(c),
		Tags:     tags,
	}
	if err := s.db.Create(&doc).Error; err != nil {
		os.Remove(dst)
		fail(c, http.StatusInternalServerError, "failed to create document row")
		return
	}
	// reload with tags for the response
	if err := s.db.Preload("Tags").First(&doc, doc.ID).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to load document")
		return
	}
	respond(c, http.StatusCreated, doc)
}

// ListDocuments handles GET /api/documents?folderId=&tagId=&q=
// folderId may be a number or the literal "unfiled" (folder_id IS NULL).
func (s *Server) ListDocuments(c *gin.Context) {
	q := s.db.Model(&models.Document{}).Preload("Tags").Where("owner_id = ?", userID(c))

	if raw := c.Query("folderId"); raw != "" {
		if raw == "unfiled" {
			q = q.Where("folder_id IS NULL")
		} else if fid, err := strconv.ParseUint(raw, 10, 64); err == nil {
			q = q.Where("folder_id = ?", fid)
		} else {
			fail(c, http.StatusBadRequest, "invalid folderId")
			return
		}
	}
	if raw := c.Query("tagId"); raw != "" {
		tid, err := strconv.ParseUint(raw, 10, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "invalid tagId")
			return
		}
		q = q.Joins("JOIN document_tags dt ON dt.document_id = documents.id AND dt.tag_id = ?", tid)
	}
	if raw := strings.TrimSpace(c.Query("q")); raw != "" {
		q = q.Where("title LIKE ?", "%"+raw+"%")
	}

	var docs []models.Document
	if err := q.Order("documents.created_at DESC").Find(&docs).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to list documents")
		return
	}
	if docs == nil {
		docs = []models.Document{}
	}
	respond(c, http.StatusOK, docs)
}

// GetDocument handles GET /api/documents/:id
func (s *Server) GetDocument(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	if err := s.db.Preload("Tags").First(&doc, id).Error; err != nil {
		fail(c, http.StatusNotFound, "document not found")
		return
	}
	respond(c, http.StatusOK, doc)
}

type updateDocumentInput struct {
	Title    *string `json:"title"`
	FolderID *uint64 `json:"folderId"` // absent = no change; 0 = move to root (NULL)
}

// UpdateDocument handles PATCH /api/documents/:id
func (s *Server) UpdateDocument(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	var in updateDocumentInput
	if err := c.ShouldBindJSON(&in); err != nil {
		fail(c, http.StatusBadRequest, "invalid JSON body")
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	if in.Title != nil {
		if strings.TrimSpace(*in.Title) == "" {
			fail(c, http.StatusBadRequest, "title must not be empty")
			return
		}
		doc.Title = strings.TrimSpace(*in.Title)
	}
	if in.FolderID != nil {
		if *in.FolderID == 0 {
			doc.FolderID = nil
		} else {
			var f models.Folder
			if err := s.db.Where("id = ? AND owner_id = ?", *in.FolderID, userID(c)).First(&f).Error; err != nil {
				fail(c, http.StatusBadRequest, "folder not found")
				return
			}
			doc.FolderID = in.FolderID
		}
	}
	if err := s.db.Save(&doc).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to update document")
		return
	}
	if err := s.db.Preload("Tags").First(&doc, doc.ID).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to load document")
		return
	}
	respond(c, http.StatusOK, doc)
}

// DeleteDocument handles DELETE /api/documents/:id (removes file + annotations).
func (s *Server) DeleteDocument(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	path := s.st.PDFPath(doc.FileName)
	s.db.Where("doc_id = ?", id).Delete(&models.Annotation{})
	s.db.Where("doc_id = ?", id).Delete(&models.DocumentPage{})
	s.db.Where("doc_id = ? AND owner_id = ?", id, userID(c)).Delete(&models.DocumentPosition{})
	s.db.Exec("DELETE FROM document_tags WHERE document_id = ?", id)
	if err := s.db.Delete(&doc).Error; err != nil {
		fail(c, http.StatusInternalServerError, "failed to delete document")
		return
	}
	os.Remove(path) // best effort
	os.Remove(s.thumbPath(id))
	respond(c, http.StatusOK, gin.H{"deleted": id})
}

// AttachTag handles POST /api/documents/:id/tags/:tagId
func (s *Server) AttachTag(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	tagID, ok := parseID(c, "tagId")
	if !ok {
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	var tag models.Tag
	if err := s.db.Where("id = ? AND owner_id = ?", tagID, userID(c)).First(&tag).Error; err != nil {
		fail(c, http.StatusNotFound, "tag not found")
		return
	}
	var count int64
	s.db.Raw("SELECT COUNT(*) FROM document_tags WHERE document_id = ? AND tag_id = ?", id, tagID).Scan(&count)
	if count == 0 {
		if err := s.db.Model(&doc).Association("Tags").Append(&tag); err != nil {
			fail(c, http.StatusInternalServerError, "failed to attach tag")
			return
		}
	}
	s.db.Preload("Tags").First(&doc, doc.ID)
	respond(c, http.StatusOK, doc)
}

// DetachTag handles DELETE /api/documents/:id/tags/:tagId
func (s *Server) DetachTag(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	tagID, ok := parseID(c, "tagId")
	if !ok {
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	var tag models.Tag
	if err := s.db.Where("id = ? AND owner_id = ?", tagID, userID(c)).First(&tag).Error; err != nil {
		fail(c, http.StatusNotFound, "tag not found")
		return
	}
	s.db.Model(&doc).Association("Tags").Delete(&tag)
	s.db.Preload("Tags").First(&doc, doc.ID)
	respond(c, http.StatusOK, doc)
}

// ServeFile handles GET /api/files/:id and streams the stored PDF inline.
func (s *Server) ServeFile(c *gin.Context) {
	id, ok := parseID(c, "id")
	if !ok {
		return
	}
	doc, ok := s.ownedDocument(c, id)
	if !ok {
		return
	}
	path := s.st.PDFPath(doc.FileName)
	if _, err := os.Stat(path); err != nil {
		fail(c, http.StatusNotFound, "file missing on disk")
		return
	}
	c.Header("Content-Type", "application/pdf")
	c.Header("Content-Disposition", `inline; filename="`+strings.ReplaceAll(doc.Title, `"`, "")+`"`)
	c.File(path)
}
