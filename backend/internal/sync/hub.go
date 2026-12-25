// Package sync implements the live-collaboration hub: one "room" per document
// over a WebSocket. Clients send ops, the server persists them and broadcasts
// to everyone in the room (including the sender, as an ack).
package sync

import (
	"encoding/json"
	"sync"
	"time"

	"documentos/backend/internal/models"

	"github.com/gorilla/websocket"
)

// writeWait bounds a single socket write so a dead peer cannot stall the
// write pump (and with it the room) forever.
const writeWait = 10 * time.Second

// MaxEnvelopeBytes caps WS messages in both directions (a huge stroke op can
// otherwise produce multi-MB frames that stall every client in the room).
const MaxEnvelopeBytes = 256 << 10

// Envelope is the WebSocket message envelope used in both directions.
type Envelope struct {
	Type     string              `json:"type"` // welcome|snapshot|op|delete|presence|pong|error
	Op       *models.Annotation  `json:"op,omitempty"`
	Ops      []models.Annotation `json:"ops,omitempty"`
	ID       string              `json:"id,omitempty"`
	DocID    uint64              `json:"docId,omitempty"`
	Count    int                 `json:"count,omitempty"`
	ClientID string              `json:"clientId,omitempty"`
	Error    string              `json:"error,omitempty"`
}

// Client is a single WebSocket connection.
type Client struct {
	conn *websocket.Conn
	send chan []byte
}

// NewClient wraps a connection. The write pump is started on Register.
func NewClient(conn *websocket.Conn) *Client {
	return &Client{conn: conn, send: make(chan []byte, 256)}
}

func (c *Client) writePump() {
	for msg := range c.send {
		_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
		if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
			break
		}
	}
	c.conn.Close()
}

// Send queues an envelope for delivery (never blocks the caller).
func (c *Client) Send(env Envelope) {
	data, err := json.Marshal(env)
	if err != nil {
		// Never silently drop: a failed snapshot marshal (e.g. one annotation
		// row with invalid JSON in its data column) would otherwise leave the
		// client "live" with zero ops and no explanation. Send an error
		// envelope instead so the client can fall back to REST.
		data, _ = json.Marshal(Envelope{Type: "error", Error: "failed to encode envelope: " + err.Error()})
	}
	if len(data) > MaxEnvelopeBytes {
		// never silently drop: an oversized snapshot would leave the client
		// without any ops — send an error envelope so it can fall back to REST
		data, _ = json.Marshal(Envelope{Type: "error", Error: "envelope exceeds 256 KiB limit"})
	}
	select {
	case c.send <- data:
	default:
	}
}

// Hub tracks rooms (docID -> clients).
type Hub struct {
	mu    sync.Mutex
	rooms map[uint64]map[*Client]struct{}
}

func NewHub() *Hub {
	return &Hub{rooms: make(map[uint64]map[*Client]struct{})}
}

// Register adds the client to the room and starts its write pump.
func (h *Hub) Register(docID uint64, c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[docID] == nil {
		h.rooms[docID] = make(map[*Client]struct{})
	}
	h.rooms[docID][c] = struct{}{}
	go c.writePump()
}

// Unregister removes the client and closes its send channel (ends write pump).
func (h *Hub) Unregister(docID uint64, c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if room, ok := h.rooms[docID]; ok {
		if _, ok := room[c]; ok {
			delete(room, c)
			close(c.send)
		}
		if len(room) == 0 {
			delete(h.rooms, docID)
		}
	}
}

// Broadcast sends an envelope to every client in the room. All sends happen
// under the hub lock so a closed channel is never written to.
func (h *Hub) Broadcast(docID uint64, env Envelope) {
	data, err := json.Marshal(env)
	if err != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.rooms[docID] {
		select {
		case c.send <- data:
		default: // slow consumer: drop rather than block the room
		}
	}
}

// BroadcastPresence announces the number of connected clients in the room.
func (h *Hub) BroadcastPresence(docID uint64) {
	h.mu.Lock()
	n := len(h.rooms[docID])
	h.mu.Unlock()
	h.Broadcast(docID, Envelope{Type: "presence", DocID: docID, Count: n})
}
