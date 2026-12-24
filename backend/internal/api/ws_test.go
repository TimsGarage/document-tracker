package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"documentos/backend/internal/models"
	"documentos/backend/internal/sync"

	"github.com/gorilla/websocket"
)

// wsTestServer starts a real HTTP server around the gin engine.
func wsTestServer(t *testing.T) (*httptest.Server, *Server, http.Handler) {
	t.Helper()
	srv, r := setup(t)
	ts := httptest.NewServer(r)
	t.Cleanup(ts.Close)
	return ts, srv, r
}

func dialWS(t *testing.T, ts *httptest.Server, docID uint64) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(ts.URL, "http") + "/api/ws?docId=" + itoa(docID) + "&token=" + testToken
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("dial ws: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

// readEnv reads one envelope with a deadline.
func readEnv(t *testing.T, conn *websocket.Conn) sync.Envelope {
	t.Helper()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	var env sync.Envelope
	if err := conn.ReadJSON(&env); err != nil {
		t.Fatalf("read envelope: %v", err)
	}
	return env
}

// readUntil reads envelopes until one of the given types arrives.
func readUntil(t *testing.T, conn *websocket.Conn, types ...string) sync.Envelope {
	t.Helper()
	want := map[string]bool{}
	for _, ty := range types {
		want[ty] = true
	}
	for i := 0; i < 50; i++ {
		env := readEnv(t, conn)
		if want[env.Type] {
			return env
		}
	}
	t.Fatalf("never saw message of type %v", types)
	return sync.Envelope{}
}

func TestWSRejectsUnknownDoc(t *testing.T) {
	ts, _, _ := wsTestServer(t)
	url := "ws" + strings.TrimPrefix(ts.URL, "http") + "/api/ws?docId=999&token=" + testToken
	_, resp, err := websocket.DefaultDialer.Dial(url, nil)
	if err == nil {
		t.Fatalf("expected dial to fail for missing doc")
	}
	if resp == nil || resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404, got %v", resp)
	}
}

func TestWebSocketLiveSync(t *testing.T) {
	ts, _, r := wsTestServer(t)

	// create a document via REST
	doc := uploadPDF(t, r, nil)

	// seed one annotation via REST so we can verify snapshot delivery
	var rec *httptest.ResponseRecorder
	seed := []map[string]any{{"id": "seed", "kind": "text", "page": 1, "data": map[string]any{"x": 1, "y": 2, "text": "hi"}}}
	rec = do(t, r, http.MethodPut, "/api/documents/"+itoa(doc.ID)+"/annotations", seed, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("seed upsert: %d %s", rec.Code, rec.Body.String())
	}

	// client 1 connects: welcome, snapshot (with seed), presence(1)
	c1 := dialWS(t, ts, doc.ID)
	welcome := readUntil(t, c1, "welcome")
	if welcome.ClientID == "" {
		t.Fatalf("welcome missing clientId")
	}
	snap := readUntil(t, c1, "snapshot")
	if len(snap.Ops) != 1 || snap.Ops[0].ID != "seed" {
		t.Fatalf("snapshot should contain seed op, got %+v", snap.Ops)
	}
	pres := readUntil(t, c1, "presence")
	if pres.Count != 1 {
		t.Fatalf("presence should be 1, got %d", pres.Count)
	}

	// client 2 connects
	c2 := dialWS(t, ts, doc.ID)
	readUntil(t, c2, "welcome")
	snap2 := readUntil(t, c2, "snapshot")
	if len(snap2.Ops) != 1 || snap2.Ops[0].ID != "seed" {
		t.Fatalf("c2 snapshot wrong: %+v", snap2.Ops)
	}
	readUntil(t, c2, "presence")
	// c1 should see presence bump to 2
	pres2 := readUntil(t, c1, "presence")
	if pres2.Count != 2 {
		t.Fatalf("c1 should see presence 2, got %d", pres2.Count)
	}

	// c1 sends an op -> both clients receive it, and it is persisted
	stroke := map[string]any{
		"id":   "op-from-c1",
		"kind": "stroke",
		"page": 1,
		"data": map[string]any{"points": []any{[]any{10.5, 20.25}, []any{30, 40}}, "color": "#dc2626", "width": 2},
	}
	if err := c1.WriteJSON(map[string]any{"type": "op", "op": stroke}); err != nil {
		t.Fatalf("write op: %v", err)
	}
	echo1 := readUntil(t, c1, "op")
	echo2 := readUntil(t, c2, "op")
	for _, env := range []sync.Envelope{echo1, echo2} {
		if env.Op == nil || env.Op.ID != "op-from-c1" || env.Op.Kind != "stroke" || env.Op.DocID != doc.ID {
			t.Fatalf("bad op broadcast: %+v", env)
		}
		if env.Op.UpdatedAt.IsZero() {
			t.Fatalf("server must stamp updatedAt")
		}
	}
	// persisted?
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	ops := decode[[]models.Annotation](t, rec)
	found := false
	for _, a := range ops {
		if a.ID == "op-from-c1" {
			found = true
		}
	}
	if !found {
		t.Fatalf("op not persisted; annotations: %+v", ops)
	}

	// c2 sends an op -> c1 receives it (cross-device live sync)
	hl := map[string]any{
		"id":   "op-from-c2",
		"kind": "highlight",
		"page": 2,
		"data": map[string]any{"quads": []any{[]any{0, 100, 200, 100, 200, 90, 0, 90}}, "color": "#fde047"},
	}
	if err := c2.WriteJSON(map[string]any{"type": "op", "op": hl}); err != nil {
		t.Fatalf("write op c2: %v", err)
	}
	got := readUntil(t, c1, "op")
	if got.Op == nil || got.Op.ID != "op-from-c2" || got.Op.Page != 2 {
		t.Fatalf("c1 did not receive c2 op: %+v", got)
	}

	// invalid op -> error envelope, not persisted
	if err := c1.WriteJSON(map[string]any{"type": "op", "op": map[string]any{"id": "bad", "kind": "nope", "page": 1, "data": map[string]any{"a": 1}}}); err != nil {
		t.Fatalf("write bad op: %v", err)
	}
	errEnv := readUntil(t, c1, "error")
	if errEnv.Error == "" {
		t.Fatalf("expected error message")
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	ops = decode[[]models.Annotation](t, rec)
	for _, a := range ops {
		if a.ID == "bad" {
			t.Fatalf("invalid op must not be persisted")
		}
	}

	// c2 deletes the op -> both receive delete, row gone
	if err := c2.WriteJSON(map[string]any{"type": "delete", "id": "op-from-c1"}); err != nil {
		t.Fatalf("write delete: %v", err)
	}
	d1 := readUntil(t, c1, "delete")
	d2 := readUntil(t, c2, "delete")
	if d1.ID != "op-from-c1" || d2.ID != "op-from-c1" {
		t.Fatalf("bad delete broadcast: %+v / %+v", d1, d2)
	}
	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	ops = decode[[]models.Annotation](t, rec)
	for _, a := range ops {
		if a.ID == "op-from-c1" {
			t.Fatalf("deleted op still present")
		}
	}

	// ping -> pong
	if err := c1.WriteJSON(map[string]any{"type": "ping"}); err != nil {
		t.Fatalf("ping: %v", err)
	}
	if env := readUntil(t, c1, "pong"); env.Type != "pong" {
		t.Fatalf("expected pong")
	}

	// late joiner gets full snapshot including ops from other clients
	c3 := dialWS(t, ts, doc.ID)
	readUntil(t, c3, "welcome")
	snap3 := readUntil(t, c3, "snapshot")
	ids := map[string]bool{}
	for _, a := range snap3.Ops {
		ids[a.ID] = true
	}
	if !ids["seed"] || !ids["op-from-c2"] {
		t.Fatalf("late joiner snapshot missing ops: %+v", snap3.Ops)
	}
	if ids["op-from-c1"] {
		t.Fatalf("deleted op must not be in snapshot")
	}
}

// TestWSDeadPeerDropped is the regression guard for ghost presence: a client
// that vanishes without a close frame (killed tab, dropped network — simulated
// here by a client that never reads, so it never answers the server's WS
// pings) must be unregistered within ~wsPongWait, and the surviving client
// must see the presence count drop. Before the keepalive was added, the server
// blocked in ReadJSON forever and the ghost inflated the count indefinitely.
func TestWSDeadPeerDropped(t *testing.T) {
	oldPong, oldPing := wsPongWait, wsPingPeriod
	wsPongWait, wsPingPeriod = 300*time.Millisecond, 100*time.Millisecond
	t.Cleanup(func() { wsPongWait, wsPingPeriod = oldPong, oldPing })

	ts, _, r := wsTestServer(t)
	doc := uploadPDF(t, r, nil)

	c1 := dialWS(t, ts, doc.ID)
	readUntil(t, c1, "welcome")
	readUntil(t, c1, "snapshot")
	if p := readUntil(t, c1, "presence"); p.Count != 1 {
		t.Fatalf("presence should be 1, got %d", p.Count)
	}

	c2 := dialWS(t, ts, doc.ID)
	readUntil(t, c2, "welcome")
	readUntil(t, c2, "snapshot")
	if p := readUntil(t, c2, "presence"); p.Count != 2 {
		t.Fatalf("presence should be 2, got %d", p.Count)
	}
	if p := readUntil(t, c1, "presence"); p.Count != 2 {
		t.Fatalf("c1 should see presence 2, got %d", p.Count)
	}

	// c1 becomes a ghost: it never reads again, so the gorilla client never
	// processes the server's ping frames and never sends pongs. No close
	// frame is sent — exactly like a tab killed by the OS.
	c1.SetPingHandler(func(string) error { return nil })

	// c2 keeps reading (and therefore keeps answering pings); it must see
	// the presence count drop to 1 once the server's read deadline for c1
	// expires.
	deadline := time.Now().Add(10 * time.Second)
	for {
		if time.Now().After(deadline) {
			t.Fatalf("ghost client was never dropped; presence never returned to 1")
		}
		c2.SetReadDeadline(time.Now().Add(2 * time.Second))
		var env sync.Envelope
		if err := c2.ReadJSON(&env); err != nil {
			t.Fatalf("c2 read while waiting for presence drop: %v", err)
		}
		if env.Type == "presence" && env.Count == 1 {
			return
		}
	}
}

// TestWSConcurrentOps simulates two devices writing the same annotation id;
// the server persists the last write (LWW by arrival order, clients resolve
// by server-stamped updatedAt).
func TestWSConcurrentOps(t *testing.T) {
	ts, _, r := wsTestServer(t)
	doc := uploadPDF(t, r, nil)
	var rec *httptest.ResponseRecorder

	c1 := dialWS(t, ts, doc.ID)
	c2 := dialWS(t, ts, doc.ID)
	readUntil(t, c1, "welcome")
	readUntil(t, c1, "snapshot")
	readUntil(t, c1, "presence")
	readUntil(t, c2, "welcome")
	readUntil(t, c2, "snapshot")
	readUntil(t, c2, "presence")
	readUntil(t, c1, "presence") // 2

	write := func(conn *websocket.Conn, text string) {
		if err := conn.WriteJSON(map[string]any{"type": "op", "op": map[string]any{
			"id": "shared", "kind": "text", "page": 1,
			"data": map[string]any{"x": 0, "y": 0, "text": text, "color": "#000", "size": 12},
		}}); err != nil {
			t.Fatalf("write: %v", err)
		}
	}
	write(c1, "from-ipad")
	readUntil(t, c1, "op")
	readUntil(t, c2, "op")
	write(c2, "from-laptop")
	e1 := readUntil(t, c1, "op")
	e2 := readUntil(t, c2, "op")
	if e1.Op == nil || e2.Op == nil {
		t.Fatalf("missing echo")
	}

	rec = do(t, r, http.MethodGet, "/api/documents/"+itoa(doc.ID)+"/annotations", nil, "")
	ops := decode[[]models.Annotation](t, rec)
	if len(ops) != 1 || ops[0].ID != "shared" {
		t.Fatalf("concurrent upsert should keep one row: %+v", ops)
	}
	var data map[string]any
	if err := json.Unmarshal(ops[0].Data, &data); err != nil {
		t.Fatalf("unmarshal data: %v", err)
	}
	if data["text"] != "from-laptop" {
		t.Fatalf("last write should win, got %v", data["text"])
	}
}
