package api

import (
	"net/http"
	"testing"
	"time"

	"documentos/backend/internal/sync"
)

// TestSnapshotSurvivesPoisonRow reproduces the production incident where
// annotations stopped loading on page open while the sync pill showed
// "connected" and new notes vanished on reopen.
//
// Mechanism: one annotation row whose data column holds INVALID JSON (e.g.
// NaN coordinates from a historical drawing glitch) makes json.Marshal of
// the snapshot envelope fail. sync.Client.Send silently returns on marshal
// error, so the client receives NO snapshot and NO error — it sits "live"
// with zero ops forever. Single-op broadcasts still work (they marshal
// fine), which is why new notes appear during a session but vanish on
// reopen. Rolling back the frontend cannot help: the poison row is still
// in the DB.
//
// The desired behavior asserted here: a poison row must never take down a
// whole document — either the snapshot arrives with the valid ops (poison
// row skipped), or an explicit error envelope is sent so the client can
// fall back to REST. Silence is the bug.
func TestSnapshotSurvivesPoisonRow(t *testing.T) {
	ts, srv, r := wsTestServer(t)
	doc := uploadPDF(t, r, nil)

	// one valid annotation via REST
	seed := []map[string]any{{"id": "seed", "kind": "text", "page": 1, "data": map[string]any{"x": 1, "y": 2, "text": "hi"}}}
	rec := do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations", seed, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("seed upsert: %d %s", rec.Code, rec.Body.String())
	}

	// poison row straight into the DB, bypassing JSON binding — simulates
	// historical corruption (invalid JSON in the data column)
	err := srv.db.Exec(
		"INSERT INTO annotations (id, doc_id, kind, page, data, owner_id, updated_at, created_at) "+
			"VALUES (?, ?, 'stroke', 1, ?, 'poison-test', datetime('now'), datetime('now'))",
		"poison-row", doc.ID, `{"points":[[NaN,100],[200,300]]}`,
	).Error
	if err != nil {
		t.Fatalf("insert poison row: %v", err)
	}

	conn := dialWS(t, ts, doc.ID)
	readUntil(t, conn, "welcome")

	// After welcome, the server sends snapshot then presence. Read until we
	// see snapshot or error; a read deadline expiring means NOTHING usable
	// was sent — the exact production symptom.
	deadline := time.Now().Add(4 * time.Second)
	for {
		conn.SetReadDeadline(deadline)
		var env sync.Envelope
		if err := conn.ReadJSON(&env); err != nil {
			t.Fatalf("REPRODUCED: client connected but received no snapshot and no error envelope "+
				"(would show 'connected' with zero annotations): %v", err)
		}
		switch env.Type {
		case "presence":
			continue // expected noise, keep waiting
		case "error":
			// acceptable: explicit error lets the client fall back to REST
			return
		case "snapshot":
			found := false
			for _, op := range env.Ops {
				if op.ID == "seed" {
					found = true
				}
				if op.ID == "poison-row" {
					t.Fatalf("poison row was delivered in the snapshot — it must be skipped or rejected")
				}
			}
			if !found {
				t.Fatalf("snapshot arrived but is missing the valid seed op: %+v", env.Ops)
			}
			return // pass: valid ops delivered despite the poison row
		}
	}
}

// TestSnapshotSkipsInvalidJSONBlob matches the production DB shape: all rows
// are BLOB-typed, but one row's bytes are invalid JSON (NaN coordinate).
// Such a row scans fine but makes json.Marshal of the snapshot envelope
// fail — before the fix, sync.Client.Send silently dropped the whole
// snapshot (client: "connected", zero ops, new notes vanish on reopen).
func TestSnapshotSkipsInvalidJSONBlob(t *testing.T) {
	ts, srv, r := wsTestServer(t)
	doc := uploadPDF(t, r, nil)

	seed := []map[string]any{{"id": "seed", "kind": "text", "page": 1, "data": map[string]any{"x": 1, "y": 2, "text": "hi"}}}
	rec := do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations", seed, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("seed upsert: %d %s", rec.Code, rec.Body.String())
	}

	// []byte driver value => stored as BLOB (same typeof as app-written rows),
	// but the bytes are invalid JSON.
	err := srv.db.Exec(
		"INSERT INTO annotations (id, doc_id, kind, page, data, owner_id, updated_at, created_at) "+
			"VALUES (?, ?, 'stroke', 1, ?, 'poison-test', datetime('now'), datetime('now'))",
		"poison-blob", doc.ID, []byte(`{"points":[[NaN,100],[200,300]]}`),
	).Error
	if err != nil {
		t.Fatalf("insert poison blob: %v", err)
	}

	conn := dialWS(t, ts, doc.ID)
	readUntil(t, conn, "welcome")

	deadline := time.Now().Add(4 * time.Second)
	for {
		conn.SetReadDeadline(deadline)
		var env sync.Envelope
		if err := conn.ReadJSON(&env); err != nil {
			t.Fatalf("REPRODUCED: no snapshot and no error envelope (silent drop): %v", err)
		}
		switch env.Type {
		case "presence":
			continue
		case "error":
			t.Fatalf("server sent error envelope instead of a usable snapshot: %+v", env)
		case "snapshot":
			found := false
			for _, op := range env.Ops {
				if op.ID == "seed" {
					found = true
				}
				if op.ID == "poison-blob" {
					t.Fatalf("poison blob row was delivered — it must be filtered out")
				}
			}
			if !found {
				t.Fatalf("snapshot missing the valid seed op: %+v", env.Ops)
			}
			return // pass
		}
	}
}
