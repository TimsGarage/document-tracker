// Command seed populates the local dev database with sample folders and
// generated PDFs owned by the fixed dev-mode user, so `make dev` has
// something to show immediately. It is idempotent: existing rows (matched
// by owner+name / owner+title) are left untouched.
//
// Run from the repo root via `make seed`. All data lands under DATA_DIR
// (backend/data), which is gitignored.
package main

import (
	"bytes"
	"fmt"
	"log"
	"os"
	"strings"

	"documentos/backend/internal/config"
	"documentos/backend/internal/models"
	"documentos/backend/internal/store"

	"github.com/google/uuid"
)

// devUserSub is the fixed subject the Tapu SDK assigns to any token in dev
// mode (TAPU_ISSUER_URL unset), so seeded rows are visible to `make dev`.
const devUserSub = "00000000-0000-0000-0000-000000000001"

// folders maps a slash-separated path to nothing; parents are created first.
var seedFolders = []string{
	"Work",
	"Work/Invoices",
	"Personal",
	"Reading list",
}

// seedDoc is one sample document: Pages == nil means a single-page PDF.
type seedDoc struct {
	Title  string
	Folder string // "" = unfiled
	Pages  []string
}

var seedDocs = []seedDoc{
	{Title: "Random Scan", Folder: ""},
	{Title: "Quarterly Report", Folder: "Work"},
	{Title: "Invoice 001", Folder: "Work/Invoices"},
	{Title: "Invoice 002", Folder: "Work/Invoices"},
	{Title: "Rent Agreement", Folder: "Personal"},
	{Title: "Research Notes", Folder: "Reading list"},
	{
		Title:  "Technical Handbook (sample)",
		Folder: "Reading list",
		Pages: []string{
			"Chapter 1 - Introduction",
			"Chapter 2 - Linear Algebra",
			"Chapter 3 - Differential Equations",
			"Chapter 4 - Probability",
			"Chapter 5 - Worked Examples",
		},
	},
	{Title: "Big Book (1000 pages)", Folder: "Reading list", Pages: bigPages(1000)},
}

// bigPages generates n page titles for a large test document.
func bigPages(n int) []string {
	pages := make([]string, n)
	for i := 0; i < n; i++ {
		pages[i] = fmt.Sprintf("Page %d of %d — filler content for load testing", i+1, n)
	}
	return pages
}

func main() {
	cfg := config.Load()
	st, err := store.Open(cfg)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	db := st.DB

	folderIDs := map[string]*uint64{"": nil}
	for _, path := range seedFolders {
		name := path[strings.LastIndex(path, "/")+1:]
		var parentID *uint64
		if i := strings.LastIndex(path, "/"); i >= 0 {
			parentID = folderIDs[path[:i]]
		}
		var f models.Folder
		q := db.Where("owner_id = ? AND name = ?", devUserSub, name)
		if parentID == nil {
			q = q.Where("parent_id IS NULL")
		} else {
			q = q.Where("parent_id = ?", *parentID)
		}
		err := q.First(&f).Error
		if err != nil {
			f = models.Folder{Name: name, ParentID: parentID, OwnerID: devUserSub}
			if err := db.Create(&f).Error; err != nil {
				log.Fatalf("create folder %s: %v", path, err)
			}
			log.Printf("created folder %s", path)
		} else {
			log.Printf("folder %s already exists", path)
		}
		id := f.ID
		folderIDs[path] = &id
	}

	for _, sd := range seedDocs {
		var count int64
		db.Model(&models.Document{}).
			Where("owner_id = ? AND title = ?", devUserSub, sd.Title).
			Count(&count)
		if count > 0 {
			log.Printf("document %q already exists, skipping", sd.Title)
			continue
		}
		var pdf []byte
		if len(sd.Pages) > 1 {
			pdf = makeMultiPagePDF(sd.Pages)
		} else {
			pdf = makePDF(sd.Title, "Sample document seeded for local development.")
		}
		stored := uuid.NewString() + ".pdf"
		if err := os.WriteFile(st.PDFPath(stored), pdf, 0o644); err != nil {
			log.Fatalf("write pdf: %v", err)
		}
		doc := models.Document{
			Title:    sd.Title,
			FileName: stored,
			Size:     int64(len(pdf)),
			FolderID: folderIDs[sd.Folder],
			OwnerID:  devUserSub,
		}
		if err := db.Create(&doc).Error; err != nil {
			log.Fatalf("create document %q: %v", sd.Title, err)
		}
		log.Printf("seeded %q (%d pages, %d bytes) in %q", sd.Title, max(1, len(sd.Pages)), len(pdf), folderPathOrUnfiled(sd.Folder))
	}
	fmt.Println("seed done")
}

func folderPathOrUnfiled(path string) string {
	if path == "" {
		return "unfiled"
	}
	return path
}

// makePDF builds a minimal valid single-page PDF (Helvetica) with the given
// text lines. Enough for pdf.js to render in the editor.
func makePDF(lines ...string) []byte {
	var content bytes.Buffer
	content.WriteString("BT /F1 20 Tf 72 720 Td ")
	content.WriteString("(" + esc(lines[0]) + ") Tj /F1 12 Tf")
	// pad with body lines so the page (and its thumbnail) visibly has text
	for i := 0; i < 12; i++ {
		ln := fmt.Sprintf("Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod %d.", i)
		if i < len(lines)-1 {
			ln = lines[i+1]
		}
		gap := 18
		if i == 0 {
			gap = 26
		}
		content.WriteString(fmt.Sprintf(" 0 -%d Td (%s) Tj", gap, esc(ln)))
	}
	content.WriteString(" ET")

	var b bytes.Buffer
	offsets := make([]int, 6) // objects 1..5
	obj := func(n int, body string) {
		offsets[n] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", n, body)
	}
	b.WriteString("%PDF-1.4\n")
	obj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	obj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>")
	obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	offsets[5] = b.Len()
	fmt.Fprintf(&b, "5 0 obj\n<< /Length %d >>\nstream\n", content.Len())
	b.Write(content.Bytes())
	b.WriteString("\nendstream\nendobj\n")

	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 6\n0000000000 65535 f \n")
	for i := 1; i <= 5; i++ {
		fmt.Fprintf(&b, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&b, "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", xref)
	return b.Bytes()
}

// makeMultiPagePDF builds a valid PDF with one page per given title
// (plus a small body line), enough for pdf.js to render every page.
func makeMultiPagePDF(titles []string) []byte {
	n := len(titles)
	// objects: 1 catalog, 2 pages, 3 font, then per page: page obj, content obj
	total := 3 + 2*n
	var b bytes.Buffer
	offsets := make([]int, total+1)
	obj := func(id int, body string) {
		offsets[id] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", id, body)
	}
	b.WriteString("%PDF-1.4\n")
	kids := make([]string, n)
	for i := range titles {
		kids[i] = fmt.Sprintf("%d 0 R", 4+2*i)
	}
	obj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	obj(2, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), n))
	obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	for i, title := range titles {
		pageID := 4 + 2*i
		contentID := 5 + 2*i
		obj(pageID, fmt.Sprintf(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>",
			contentID))
		// several body lines so thumbnails visibly contain text
		var sb strings.Builder
		sb.WriteString(fmt.Sprintf("BT /F1 22 Tf 72 720 Td (%s) Tj /F1 12 Tf", esc(title)))
		sb.WriteString(fmt.Sprintf(" 0 -30 Td (Sample page %d of %d — seeded for local development.) Tj", i+1, n))
		for j := 0; j < 10; j++ {
			sb.WriteString(fmt.Sprintf(" 0 -18 Td (Lorem ipsum dolor sit amet, consectetur adipiscing elit %d.%d.) Tj", i, j))
		}
		sb.WriteString(" ET")
		content := sb.String()
		obj(contentID, fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content))
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", total+1)
	for i := 1; i <= total; i++ {
		fmt.Fprintf(&b, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", total+1, xref)
	return b.Bytes()
}

// esc escapes a string for a PDF literal string.
func esc(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `(`, `\(`)
	s = strings.ReplaceAll(s, `)`, `\)`)
	return s
}
