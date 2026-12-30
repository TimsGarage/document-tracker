package api

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"documentos/backend/internal/config"
	"documentos/backend/internal/models"
	"documentos/backend/internal/store"
	tapugin "github.com/timsgarage/tapu/sdk/go/gin"

	"github.com/gin-gonic/gin"
)

// setup builds a Server backed by a temp dir + temp sqlite db.
func setup(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	cfg := &config.Config{
		Port:        "0",
		DataDir:     dir,
		DBDriver:    "sqlite",
		DatabaseURL: filepath.Join(dir, "test.db"),
		CORSOrigin:  "*",
	}
	st, err := store.Open(cfg)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	testCfg, testStore = cfg, st
	// Dev mode of the Tapu SDK: any bearer token is accepted and mapped to
	// the fixed dev claims (subject 0000...0001, username dev-user).
	mw, err := tapugin.NewMiddleware(tapugin.Config{DevMode: true, Audience: "documentos"})
	if err != nil {
		t.Fatalf("tapu middleware: %v", err)
	}
	srv := NewServerWithAuth(cfg, st, mw)

	h := http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		req.Header.Set("Authorization", "Bearer test-token")
		srv.r.ServeHTTP(w, req)
	})
	return srv, h
}

// testToken is accepted by the Tapu dev-mode middleware used in tests.
const testToken = "test-token"

// testCfg/testStore are the config and store of the most recent setup() call
// (tests in this package do not run in parallel).
var testCfg *config.Config
var testStore *store.Store

// serverWithClaims builds a Server on an existing store whose dev-mode
// claims identify the given Tapu user (used for owner-isolation tests).
func serverWithClaims(t *testing.T, cfg *config.Config, st *store.Store, username, sub string) (*Server, http.Handler) {
	t.Helper()
	claims := tapugin.DefaultDevClaims("documentos")
	claims.Username = username
	claims.Subject = sub
	mw, err := tapugin.NewMiddleware(tapugin.Config{DevMode: true, Audience: "documentos", DevClaims: claims})
	if err != nil {
		t.Fatalf("tapu middleware: %v", err)
	}
	srv := NewServerWithAuth(cfg, st, mw)
	h := http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		req.Header.Set("Authorization", "Bearer test-token")
		srv.r.ServeHTTP(w, req)
	})
	return srv, h
}

func do(t *testing.T, h http.Handler, method, path string, body any, contentType string) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		switch b := body.(type) {
		case []byte:
			reader = bytes.NewReader(b)
		case string:
			reader = bytes.NewReader([]byte(b))
		default:
			raw, err := json.Marshal(body)
			if err != nil {
				t.Fatalf("marshal body: %v", err)
			}
			reader = bytes.NewReader(raw)
		}
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode response %q: %v", rec.Body.String(), err)
	}
	return out
}

func uploadReq(t *testing.T, filename string, content []byte, fields map[string]string) (*http.Request, string) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := w.WriteField(k, v); err != nil {
			t.Fatalf("write field: %v", err)
		}
	}
	part, err := w.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := part.Write(content); err != nil {
		t.Fatalf("write content: %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("close writer: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/documents", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	return req, w.FormDataContentType()
}

func uploadPDF(t *testing.T, h http.Handler, fields map[string]string) models.Document {
	t.Helper()
	if fields == nil {
		fields = map[string]string{}
	}
	req, _ := uploadReq(t, "paper.pdf", fakePDF, fields)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("upload failed: %d %s", rec.Code, rec.Body.String())
	}
	return decode[models.Document](t, rec)
}

var fakePDF = []byte("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF")

func TestHealth(t *testing.T) {
	_, r := setup(t)
	rec := do(t, r, http.MethodGet, "/api/health", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("health: got %d", rec.Code)
	}
}

func TestFolderCRUD(t *testing.T) {
	_, r := setup(t)

	// create root folder
	rec := do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "Research"}, "application/json")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create folder: %d %s", rec.Code, rec.Body.String())
	}
	root := decode[models.Folder](t, rec)
	if root.ID == 0 || root.ParentID != nil {
		t.Fatalf("unexpected folder: %+v", root)
	}

	// create child folder
	rec = do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "Papers", "parentId": root.ID}, "application/json")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create child: %d %s", rec.Code, rec.Body.String())
	}
	child := decode[models.Folder](t, rec)
	if child.ParentID == nil || *child.ParentID != root.ID {
		t.Fatalf("child parent wrong: %+v", child)
	}

	// create grandchild
	rec = do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "2024", "parentId": child.ID}, "application/json")
	grand := decode[models.Folder](t, rec)

	// list is flat with parentId
	rec = do(t, r, http.MethodGet, "/api/folders", nil, "")
	folders := decode[[]models.Folder](t, rec)
	if len(folders) != 3 {
		t.Fatalf("want 3 folders, got %d", len(folders))
	}

	// rename
	rec = do(t, r, http.MethodPatch, "/api/folders/"+itoa(root.ID), map[string]any{"name": "Science"}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("rename: %d %s", rec.Code, rec.Body.String())
	}
	if got := decode[models.Folder](t, rec); got.Name != "Science" {
		t.Fatalf("rename failed: %+v", got)
	}

	// cycle: move root under grandchild -> 409
	rec = do(t, r, http.MethodPatch, "/api/folders/"+itoa(root.ID), map[string]any{"parentId": grand.ID}, "application/json")
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 for cycle, got %d", rec.Code)
	}
	// self-parent -> 409
	rec = do(t, r, http.MethodPatch, "/api/folders/"+itoa(root.ID), map[string]any{"parentId": root.ID}, "application/json")
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 for self parent, got %d", rec.Code)
	}
	// move child to root (parentId: 0 clears)
	rec = do(t, r, http.MethodPatch, "/api/folders/"+itoa(child.ID), map[string]any{"parentId": 0}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("clear parent: %d %s", rec.Code, rec.Body.String())
	}
	if got := decode[models.Folder](t, rec); got.ParentID != nil {
		t.Fatalf("expected parent cleared: %+v", got)
	}

	// document in folder becomes unfiled when folder is deleted; children re-parented
	doc := uploadPDF(t, r, map[string]string{"folderId": itoa(child.ID)})
	rec = do(t, r, http.MethodDelete, "/api/folders/"+itoa(child.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete folder: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID), nil, "")
	got := decode[models.Document](t, rec)
	if got.FolderID != nil {
		t.Fatalf("doc should be unfiled after folder delete: %+v", got)
	}
	rec = do(t, r, http.MethodGet, "/api/folders/"+itoa(grand.ID), nil, "")
	if rec.Code == http.StatusOK {
		g := decode[models.Folder](t, rec)
		if g.ParentID == nil || *g.ParentID != root.ID {
			t.Fatalf("grandchild should be re-parented to root: %+v", g)
		}
	}

	// invalid parent on create -> 400
	rec = do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "x", "parentId": 99999}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
	// empty name -> 400
	rec = do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "  "}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty name, got %d", rec.Code)
	}
}

func TestTagCRUD(t *testing.T) {
	_, r := setup(t)

	rec := do(t, r, http.MethodPost, "/api/tags", map[string]any{"name": "important", "color": "#ef4444"}, "application/json")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create tag: %d %s", rec.Code, rec.Body.String())
	}
	tag := decode[models.Tag](t, rec)

	// duplicate name -> 409
	rec = do(t, r, http.MethodPost, "/api/tags", map[string]any{"name": "important"}, "application/json")
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 duplicate tag, got %d", rec.Code)
	}

	// default color
	rec = do(t, r, http.MethodPost, "/api/tags", map[string]any{"name": "todo"}, "application/json")
	def := decode[models.Tag](t, rec)
	if def.Color == "" {
		t.Fatalf("expected default color")
	}

	// update
	rec = do(t, r, http.MethodPatch, "/api/tags/"+itoa(tag.ID), map[string]any{"color": "#22c55e"}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("update tag: %d %s", rec.Code, rec.Body.String())
	}
	if got := decode[models.Tag](t, rec); got.Color != "#22c55e" || got.Name != "important" {
		t.Fatalf("update wrong: %+v", got)
	}

	// list
	rec = do(t, r, http.MethodGet, "/api/tags", nil, "")
	if got := decode[[]models.Tag](t, rec); len(got) != 2 {
		t.Fatalf("want 2 tags, got %d", len(got))
	}

	// delete
	rec = do(t, r, http.MethodDelete, "/api/tags/"+itoa(tag.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete tag: %d", rec.Code)
	}
	rec = do(t, r, http.MethodGet, "/api/tags", nil, "")
	if got := decode[[]models.Tag](t, rec); len(got) != 1 {
		t.Fatalf("want 1 tag after delete, got %d", len(got))
	}
}

func TestDocumentLifecycle(t *testing.T) {
	srv, r := setup(t)

	// non-pdf rejected
	req, _ := uploadReq(t, "notes.txt", []byte("hello"), nil)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for txt, got %d", rec.Code)
	}

	// create folder + tag for wiring
	rec = do(t, r, http.MethodPost, "/api/folders", map[string]any{"name": "F1"}, "application/json")
	folder := decode[models.Folder](t, rec)
	rec = do(t, r, http.MethodPost, "/api/tags", map[string]any{"name": "t1", "color": "#3b82f6"}, "application/json")
	tag := decode[models.Tag](t, rec)

	// upload with title + folder + tags
	doc := uploadPDF(t, r, map[string]string{
		"title":    "My Paper",
		"folderId": itoa(folder.ID),
		"tagIds":   itoa(tag.ID),
	})
	if doc.Title != "My Paper" || doc.FolderID == nil || *doc.FolderID != folder.ID {
		t.Fatalf("bad doc: %+v", doc)
	}
	if len(doc.Tags) != 1 || doc.Tags[0].ID != tag.ID {
		t.Fatalf("bad tags: %+v", doc.Tags)
	}
	if doc.Size != int64(len(fakePDF)) {
		t.Fatalf("bad size: %d", doc.Size)
	}
	// file exists on disk
	if _, err := os.Stat(srv.st.PDFPath(doc.FileName)); err != nil {
		t.Fatalf("pdf not stored: %v", err)
	}

	// default title from filename
	doc2 := uploadPDF(t, r, map[string]string{"title": ""})
	if !strings.HasSuffix(doc2.Title, "paper") {
		t.Fatalf("default title wrong: %q", doc2.Title)
	}

	// list all
	rec = do(t, r, http.MethodGet, "/api/documents", nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 2 {
		t.Fatalf("want 2 docs, got %d", len(got))
	}

	// filter by folder
	rec = do(t, r, http.MethodGet, "/api/documents?folderId="+itoa(folder.ID), nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 1 || got[0].ID != doc.ID {
		t.Fatalf("folder filter wrong: %+v", got)
	}
	// unfiled
	rec = do(t, r, http.MethodGet, "/api/documents?folderId=unfiled", nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 1 || got[0].ID != doc2.ID {
		t.Fatalf("unfiled filter wrong: %+v", got)
	}
	// search (sqlite LIKE is case-insensitive for ASCII)
	rec = do(t, r, http.MethodGet, "/api/documents?q=my+pa", nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 1 || got[0].ID != doc.ID {
		t.Fatalf("search wrong: %+v", got)
	}
	rec = do(t, r, http.MethodGet, "/api/documents?q=paper", nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 2 {
		t.Fatalf("search 'paper' should match both: %+v", got)
	}
	// filter by tag
	rec = do(t, r, http.MethodGet, "/api/documents?tagId="+itoa(tag.ID), nil, "")
	if got := decode[[]models.Document](t, rec); len(got) != 1 || got[0].ID != doc.ID {
		t.Fatalf("tag filter wrong: %+v", got)
	}

	// get one / get missing
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("get doc: %d", rec.Code)
	}
	rec = do(t, r, http.MethodGet, "/api/documents/424242", nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", rec.Code)
	}

	// patch title + move to root
	rec = do(t, r, http.MethodPatch, "/api/documents/"+itoa(doc.ID), map[string]any{"title": "Renamed", "folderId": 0}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("patch: %d %s", rec.Code, rec.Body.String())
	}
	got := decode[models.Document](t, rec)
	if got.Title != "Renamed" || got.FolderID != nil {
		t.Fatalf("patch wrong: %+v", got)
	}
	// patch to bad folder -> 400
	rec = do(t, r, http.MethodPatch, "/api/documents/"+itoa(doc.ID), map[string]any{"folderId": 98765}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 bad folder, got %d", rec.Code)
	}

	// attach second tag, then detach first
	rec = do(t, r, http.MethodPost, "/api/tags", map[string]any{"name": "t2"}, "application/json")
	tag2 := decode[models.Tag](t, rec)
	rec = do(t, r, http.MethodPost, "/api/documents/"+itoa(doc.ID)+"/tags/"+itoa(tag2.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("attach: %d %s", rec.Code, rec.Body.String())
	}
	if got := decode[models.Document](t, rec); len(got.Tags) != 2 {
		t.Fatalf("want 2 tags after attach: %+v", got.Tags)
	}
	rec = do(t, r, http.MethodDelete, "/api/documents/"+itoa(doc.ID)+"/tags/"+itoa(tag.ID), nil, "")
	if got := decode[models.Document](t, rec); len(got.Tags) != 1 || got.Tags[0].ID != tag2.ID {
		t.Fatalf("detach wrong: %+v", got.Tags)
	}

	// serve file
	rec = do(t, r, http.MethodGet, "/api/files/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("serve file: %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/pdf") {
		t.Fatalf("bad content type %q", ct)
	}
	if rec.Body.String() != string(fakePDF) {
		t.Fatalf("file bytes mismatch")
	}

	// delete document -> row + file + annotations gone
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations",
		[]map[string]any{{"id": "x1", "kind": "stroke", "page": 1, "data": map[string]any{"points": []int{1, 2}}}}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("upsert ann: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, r, http.MethodDelete, "/api/documents/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete doc: %d", rec.Code)
	}
	if _, err := os.Stat(srv.st.PDFPath(doc.FileName)); !os.IsNotExist(err) {
		t.Fatalf("file should be removed, stat err=%v", err)
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("doc should be gone, got %d", rec.Code)
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("annotations of deleted doc should 404, got %d", rec.Code)
	}
}

func TestAnnotationsREST(t *testing.T) {
	_, r := setup(t)
	doc := uploadPDF(t, r, nil)

	ops := []map[string]any{
		{"id": "a1", "kind": "stroke", "page": 1, "data": map[string]any{"points": []any{[]any{1, 2}, []any{3, 4}}, "color": "#000", "width": 2}},
		{"id": "a2", "kind": "highlight", "page": 2, "data": map[string]any{"quads": []any{[]any{0, 10, 50, 10, 50, 0, 0, 0}}, "color": "#ff0"}},
		{"id": "a3", "kind": "text", "page": 1, "data": map[string]any{"x": 10, "y": 20, "text": "note", "color": "#111", "size": 12}},
	}
	rec := do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations", ops, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("upsert: %d %s", rec.Code, rec.Body.String())
	}
	saved := decode[[]models.Annotation](t, rec)
	if len(saved) != 3 {
		t.Fatalf("want 3 saved, got %d", len(saved))
	}
	for _, a := range saved {
		if a.DocID != doc.ID || a.UpdatedAt.IsZero() {
			t.Fatalf("server should stamp docId/updatedAt: %+v", a)
		}
	}

	// list
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	got := decode[[]models.Annotation](t, rec)
	if len(got) != 3 {
		t.Fatalf("want 3, got %d", len(got))
	}

	// upsert same id replaces (LWW server side)
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations",
		[]map[string]any{{"id": "a1", "kind": "stroke", "page": 1, "data": map[string]any{"points": []any{[]any{9, 9}}}}}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("re-upsert: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	got = decode[[]models.Annotation](t, rec)
	if len(got) != 3 {
		t.Fatalf("upsert should replace, still want 3, got %d", len(got))
	}

	// invalid kind -> 400
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations",
		[]map[string]any{{"id": "bad", "kind": "laser", "page": 1, "data": map[string]any{"x": 1}}}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad kind, got %d", rec.Code)
	}
	// missing data -> 400
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations",
		[]map[string]any{{"id": "bad2", "kind": "text", "page": 1}}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for missing data, got %d", rec.Code)
	}
	// page 0 -> 400
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations",
		[]map[string]any{{"id": "bad3", "kind": "text", "page": 0, "data": map[string]any{"x": 1}}}, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for page 0, got %d", rec.Code)
	}

	// delete one
	rec = do(t, r, http.MethodDelete, "/api/documents/"+itoa(doc.ID)+"/annotations/a2", nil, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("delete ann: %d", rec.Code)
	}
	rec = do(t, r, http.MethodDelete, "/api/documents/"+itoa(doc.ID)+"/annotations/a2", nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 deleting twice, got %d", rec.Code)
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	if got := decode[[]models.Annotation](t, rec); len(got) != 2 {
		t.Fatalf("want 2 after delete, got %d", len(got))
	}

	// annotations are scoped per document
	doc2 := uploadPDF(t, r, nil)
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc2.ID)+"/annotations", nil, "")
	if got := decode[[]models.Annotation](t, rec); len(got) != 0 {
		t.Fatalf("doc2 should have no annotations, got %d", len(got))
	}
}

func itoa(v uint64) string {
	return strconv.FormatUint(v, 10)
}

func TestAnonymousRejected(t *testing.T) {
	srv, _ := setup(t)
	// raw engine without any token: everything except /api/health must be 401
	for _, path := range []string{"/api/documents", "/api/folders", "/api/tags", "/api/files/1", "/api/auth/me", "/api/ws?docId=1"} {
		rec := do(t, srv.r, http.MethodGet, path, nil, "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("anonymous GET %s: expected 401, got %d", path, rec.Code)
		}
	}
	rec := do(t, srv.r, http.MethodGet, "/api/health", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("health should stay public, got %d", rec.Code)
	}
}

func TestDocumentPosition(t *testing.T) {
	_, r := setup(t) // alice (dev sub 0000...0001)
	doc := uploadPDF(t, r, map[string]string{"title": "pos-doc"})
	path := "/api/documents/" + itoa(doc.ID) + "/position"

	// never saved -> 204 (not an error; ownership failures below stay 404)
	rec := do(t, r, http.MethodGet, path, nil, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 before any save, got %d", rec.Code)
	}

	// save initial position
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 1200, "scrollLeft": 40, "zoom": 2.5}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("save: %d %s", rec.Code, rec.Body.String())
	}
	got := decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 1200 || got.ScrollLeft != 40 || got.Zoom != 2.5 || got.DocID != doc.ID {
		t.Fatalf("bad saved position: %+v", got)
	}

	// upsert: last writer wins (cross-device) — a deeper save overwrites
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 5000, "scrollLeft": 0, "zoom": 1}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("upsert: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, r, http.MethodGet, path, nil, "")
	got = decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 5000 || got.Zoom != 1 {
		t.Fatalf("upsert wrong: %+v", got)
	}
	// a shallower save DOES move the stored position back up (last writer wins,
	// so a user can set a higher scroll point after scrolling through)
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 10, "scrollLeft": 0, "zoom": 2}, "application/json")
	rec = do(t, r, http.MethodGet, path, nil, "")
	got = decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 10 || got.Zoom != 2 {
		t.Fatalf("last-writer-wins violated: %+v", got)
	}

	// scrolling back to top persists 0 (no separate reset needed anymore)
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 0, "scrollLeft": 0, "zoom": 1}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("top save: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, r, http.MethodGet, path, nil, "")
	got = decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 0 {
		t.Fatalf("top position not persisted: %+v", got)
	}
	// and a later deeper save wins again
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 9000, "zoom": 1}, "application/json")
	rec = do(t, r, http.MethodPut, path, map[string]any{"scrollTop": 100, "zoom": 1}, "application/json")
	rec = do(t, r, http.MethodGet, path, nil, "")
	got = decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 100 {
		t.Fatalf("last-writer-wins violated: %+v", got)
	}

	// invalid values are sanitized, not rejected (fresh doc to test clamping)
	doc2 := uploadPDF(t, r, map[string]string{"title": "pos-doc-2"})
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc2.ID)+"/position", map[string]any{"scrollTop": -5, "scrollLeft": -1, "zoom": 999}, "application/json")
	got = decode[models.DocumentPosition](t, rec)
	if got.ScrollTop != 0 || got.ScrollLeft != 0 || got.Zoom != 1 {
		t.Fatalf("expected sanitized position, got %+v", got)
	}

	// unknown document -> 404 (no position endpoints leak existence)
	rec = do(t, r, http.MethodPut, "/api/documents/99999/position", map[string]any{"scrollTop": 1, "zoom": 1}, "application/json")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown doc, got %d", rec.Code)
	}

	// another user cannot read alice's position
	_, bobH := serverWithClaims(t, testCfg, testStore, "bob", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
	rec = do(t, bobH, http.MethodGet, path, nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("bob should get 404 for alice's position, got %d", rec.Code)
	}
}

func TestPreferences(t *testing.T) {
	_, r := setup(t) // alice

	// no prefs yet -> 200 with data: null (consistent shape)
	rec := do(t, r, http.MethodGet, "/api/preferences", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("get empty: %d", rec.Code)
	}
	var empty struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &empty); err != nil || string(empty.Data) != "null" {
		t.Fatalf("expected data:null, got %s", rec.Body.String())
	}

	// save
	rec = do(t, r, http.MethodPut, "/api/preferences", map[string]any{"data": map[string]any{"pen": map[string]any{"width": 2, "smoothing": 0.5}}}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("put: %d %s", rec.Code, rec.Body.String())
	}
	// upsert overwrites
	rec = do(t, r, http.MethodPut, "/api/preferences", map[string]any{"data": map[string]any{"pen": map[string]any{"width": 3}}}, "application/json")
	rec = do(t, r, http.MethodGet, "/api/preferences", nil, "")
	var got struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	var data map[string]any
	if err := json.Unmarshal(got.Data, &data); err != nil || data["pen"].(map[string]any)["width"] != 3.0 {
		t.Fatalf("upsert wrong: %s", got.Data)
	}

	// invalid JSON rejected
	rec = do(t, r, http.MethodPut, "/api/preferences", `{"data":`, "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for malformed body, got %d", rec.Code)
	}

	// other user cannot see alice's prefs
	_, bobH := serverWithClaims(t, testCfg, testStore, "bob", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
	rec = do(t, bobH, http.MethodGet, "/api/preferences", nil, "")
	var bob struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &bob); err != nil || string(bob.Data) != "null" {
		t.Fatalf("bob should see data:null, got %s", rec.Body.String())
	}
}

func TestSearchAndTextAndThumb(t *testing.T) {
	_, r := setup(t)
	doc := uploadPDF(t, r, map[string]string{"title": "Searchable Paper"})
	base := "/api/documents/" + itoa(doc.ID)

	// store extracted page text
	rec := do(t, r, http.MethodPut, base+"/text",
		map[string]any{"pages": []map[string]any{
			{"page": 1, "text": "hello world of linear algebra", "scanned": false},
			{"page": 2, "text": "", "scanned": true},
		}}, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("save text: %d %s", rec.Code, rec.Body.String())
	}

	// search finds page text and title
	rec = do(t, r, http.MethodGet, "/api/search?q=linear", nil, "")
	hits := decode[struct {
		Hits []SearchHit `json:"hits"`
	}](t, rec)
	found := false
	for _, h := range hits.Hits {
		if h.Kind == "page" && h.DocID == doc.ID && h.Page == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("page hit missing: %+v", hits.Hits)
	}
	rec = do(t, r, http.MethodGet, "/api/search?q=Searchable", nil, "")
	hits = decode[struct {
		Hits []SearchHit `json:"hits"`
	}](t, rec)
	if len(hits.Hits) == 0 || hits.Hits[0].Kind != "document" {
		t.Fatalf("title hit missing: %+v", hits.Hits)
	}
	// empty query -> empty hits, 200
	rec = do(t, r, http.MethodGet, "/api/search?q=", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("empty search: %d", rec.Code)
	}

	// thumbnail round-trip
	// owner asks for a thumbnail before one exists: 204, not 404 — a missing
	// optional preview is not an error (keeps error logs clean)
	rec = do(t, r, http.MethodGet, base+"/thumb", nil, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("missing thumb should be 204, got %d", rec.Code)
	}
	png := []byte{0x89, 'P', 'N', 'G', 1, 2, 3}
	req := httptest.NewRequest(http.MethodPost, base+"/thumb", bytes.NewReader(png))
	req.Header.Set("Authorization", "Bearer "+testToken)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("save thumb: %d", rec.Code)
	}
	rec = do(t, r, http.MethodGet, base+"/thumb", nil, "")
	if rec.Code != http.StatusOK || rec.Body.Bytes()[0] != 0x89 {
		t.Fatalf("get thumb: %d", rec.Code)
	}

	// other user cannot search/read
	_, bobH := serverWithClaims(t, testCfg, testStore, "bob", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
	rec = do(t, bobH, http.MethodGet, "/api/search?q=linear", nil, "")
	hits = decode[struct {
		Hits []SearchHit `json:"hits"`
	}](t, rec)
	if len(hits.Hits) != 0 {
		t.Fatalf("bob should see no hits, got %+v", hits.Hits)
	}
	rec = do(t, bobH, http.MethodGet, base+"/thumb", nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("bob thumb should 404 (not his document), got %d", rec.Code)
	}

	// deleting the doc removes pages + thumb
	rec = do(t, r, http.MethodDelete, base, nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete: %d", rec.Code)
	}
	var cnt int64
	testStore.DB.Model(&models.DocumentPage{}).Where("doc_id = ?", doc.ID).Count(&cnt)
	if cnt != 0 {
		t.Fatalf("pages not cleaned: %d", cnt)
	}
	rec = do(t, r, http.MethodGet, base+"/thumb", nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("thumb should be gone after delete, got %d", rec.Code)
	}
}

func TestLanHostDerivation(t *testing.T) {
	srv, r := setup(t)
	// FRONTEND_URL=localhost (make dev default) must NOT send the iPad to its own localhost
	srv.cfg.FrontendURL = "http://localhost:5173"

	// login from a request whose Host is the laptop's LAN IP -> redirect there
	req := httptest.NewRequest(http.MethodGet, "/auth/login?return_to=/", nil)
	req.Host = "192.168.1.42:8080"
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusFound {
		t.Fatalf("login: %d", rec.Code)
	}
	if loc := rec.Header().Get("Location"); loc != "http://192.168.1.42:5173/" {
		t.Fatalf("login redirect: got %q, want http://192.168.1.42:5173/", loc)
	}

	// CORS: default "*" reflects the request Origin so credentialed fetches work
	req = httptest.NewRequest(http.MethodGet, "/api/health", nil)
	req.Header.Set("Origin", "http://192.168.1.42:5173")
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://192.168.1.42:5173" {
		t.Fatalf("CORS reflect: got %q", got)
	}
	if rec.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("credentials header missing")
	}

	// explicit CORS_ORIGIN still wins (set before the server is built)
	cfg2 := *testCfg
	cfg2.CORSOrigin = "https://documents.example.com"
	_, r2 := serverWithClaims(t, &cfg2, testStore, "carol", "cccccccc-cccc-cccc-cccc-cccccccccccc")
	req = httptest.NewRequest(http.MethodGet, "/api/health", nil)
	req.Header.Set("Origin", "http://192.168.1.42:5173")
	rec = httptest.NewRecorder()
	r2.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "https://documents.example.com" {
		t.Fatalf("explicit CORS_ORIGIN should win, got %q", got)
	}

	// CORS_ORIGIN=localhost (the `make dev` default) must also reflect the LAN
	// request origin, otherwise iPad clients get every response blocked
	cfg3 := *testCfg
	cfg3.CORSOrigin = "http://localhost:5173"
	_, r3 := serverWithClaims(t, &cfg3, testStore, "dave", "dddddddd-dddd-dddd-dddd-dddddddddddd")
	req = httptest.NewRequest(http.MethodGet, "/api/health", nil)
	req.Header.Set("Origin", "http://192.168.1.42:5173")
	rec = httptest.NewRecorder()
	r3.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://192.168.1.42:5173" {
		t.Fatalf("localhost CORS_ORIGIN should reflect LAN origin, got %q", got)
	}
}

func TestOwnerIsolation(t *testing.T) {
	_, r := setup(t) // alice (dev sub 0000...0001)
	doc := uploadPDF(t, r, map[string]string{"title": "alice-doc"})

	// bob shares the same database but authenticates as a different Tapu user
	_, bobH := serverWithClaims(t, testCfg, testStore, "bob", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")

	rec := do(t, bobH, http.MethodGet, "/api/documents/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("bob should get 404 for alice's doc, got %d", rec.Code)
	}
	rec = do(t, bobH, http.MethodGet, "/api/documents", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("bob list: %d %s", rec.Code, rec.Body.String())
	}
	docs := decode[[]models.Document](t, rec)
	if len(docs) != 0 {
		t.Fatalf("bob should see no documents, got %d", len(docs))
	}
	rec = do(t, bobH, http.MethodGet, "/api/files/"+itoa(doc.ID), nil, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("bob should get 404 for alice's file, got %d", rec.Code)
	}
}
