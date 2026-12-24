package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"documentos/backend/internal/config"
	"documentos/backend/internal/models"
	"documentos/backend/internal/store"
	"documentos/backend/internal/sync"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	tapugin "github.com/timsgarage/tapu/sdk/go/gin"
	tapuoidc "github.com/timsgarage/tapu/sdk/go/oidc"
	"gorm.io/gorm"
)

// maxUploadBytes is the PDF upload size limit (100 MiB).
const maxUploadBytes = 100 << 20

// Server bundles dependencies for the HTTP handlers.
type Server struct {
	cfg        *config.Config
	db         *gorm.DB
	st         *store.Store
	hub        *sync.Hub
	r          *gin.Engine
	mw         *tapugin.Middleware
	oidcClient *tapuoidc.Client // nil in dev mode
	cookieName string
	csrfSecret []byte
}

// NewServer builds the gin engine with all routes. Authentication is enforced
// by the Tapu SDK middleware: only /api/health and the /auth/* flow endpoints
// are public, everything else requires a valid Tapu token (bearer header or
// HttpOnly session cookie — anonymous requests get 401).
func NewServer(cfg *config.Config, st *store.Store) *Server {
	mw, err := newTapuMiddleware(cfg)
	if err != nil {
		panic("tapu middleware: " + err.Error())
	}
	return NewServerWithAuth(cfg, st, mw)
}

// NewServerWithAuth is NewServer with an explicit Tapu middleware (used by
// tests to inject dev claims).
func NewServerWithAuth(cfg *config.Config, st *store.Store, mw *tapugin.Middleware) *Server {
	oidcClient, err := newOIDCClient(cfg)
	if err != nil {
		panic("tapu oidc client: " + err.Error())
	}
	cookieName := cfg.TapuCookieName
	if cookieName == "" {
		cookieName = "documentos_auth"
	}
	s := &Server{
		cfg:        cfg,
		db:         st.DB,
		st:         st,
		hub:        sync.NewHub(),
		mw:         mw,
		oidcClient: oidcClient,
		cookieName: cookieName,
		csrfSecret: csrfSecret(cfg),
	}

	r := gin.New()
	r.Use(gin.Recovery(), corsMiddleware(cfg.CORSOrigin), s.cookieAuthLift())

	// Browser-facing auth endpoints for the confidential backend-for-frontend
	// flow. The backend is the OAuth client; the browser only holds the
	// opaque HttpOnly session cookie.
	auth := r.Group("/auth", forwardedProtoTLS())
	auth.GET("/login", s.Login)
	auth.GET("/callback", s.Callback)
	auth.POST("/logout", s.Logout)
	auth.GET("/me", s.MeSession)

	api := r.Group("/api")
	api.GET("/health", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })

	authed := api.Group("/", mw.AuthRequired(), s.requireCSRF())
	authed.GET("/auth/me", s.Me)

	docs := authed.Group("/documents")
	docs.POST("", s.UploadDocument)
	docs.GET("", s.ListDocuments)
	docs.GET("/:id", s.GetDocument)
	docs.PATCH("/:id", s.UpdateDocument)
	docs.DELETE("/:id", s.DeleteDocument)
	docs.GET("/:id/position", s.GetPosition)
	docs.PUT("/:id/position", limitPut(), s.SavePosition)
	docs.GET("/:id/annotations", s.ListAnnotations)
	docs.PUT("/:id/annotations", s.UpsertAnnotations)
	docs.DELETE("/:id/annotations/:annotationId", s.DeleteAnnotation)
	docs.POST("/:id/tags/:tagId", s.AttachTag)
	docs.DELETE("/:id/tags/:tagId", s.DetachTag)

	authed.GET("/files/:id", s.ServeFile)

	authed.GET("/preferences", s.GetPreferences)
	authed.PUT("/preferences", limitPut(), s.SavePreferences)

	authed.GET("/search", s.Search)
	docs.PUT("/:id/text", s.SaveDocumentText)
	docs.POST("/:id/thumb", s.SaveThumbnail)
	docs.GET("/:id/thumb", s.GetThumbnail)

	folders := authed.Group("/folders")
	folders.GET("", s.ListFolders)
	folders.POST("", s.CreateFolder)
	folders.PATCH("/:id", s.UpdateFolder)
	folders.DELETE("/:id", s.DeleteFolder)

	tags := authed.Group("/tags")
	tags.GET("", s.ListTags)
	tags.POST("", s.CreateTag)
	tags.PATCH("/:id", s.UpdateTag)
	tags.DELETE("/:id", s.DeleteTag)

	authed.GET("/ws", wsTokenFromQuery(), s.HandleWS)

	s.r = r
	return s
}

// Router exposes the engine as an http.Handler (used by main and tests).
func (s *Server) Router() http.Handler { return s.r }

func corsMiddleware(origin string) gin.HandlerFunc {
	return func(c *gin.Context) {
		// With the default "*" plus credentials, browsers reject the wildcard —
		// reflect the request origin instead (LAN testing: the iPad's origin is
		// the laptop's IP, not localhost). Production should set CORS_ORIGIN.
		allow := origin
		// "*" or a localhost value (the `make dev` default) can't match a LAN
		// client — reflect the request origin so credentialed fetches work.
		if allow == "*" || isLocalhostURL(allow) {
			if o := c.GetHeader("Origin"); o != "" {
				allow = o
			}
		}
		c.Header("Access-Control-Allow-Origin", allow)
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Origin, Content-Type, Accept, Authorization, X-User-Id, X-CSRF-Token")
		// Cookie-based sessions need credentials allowed (origin must not be "*").
		c.Header("Access-Control-Allow-Credentials", "true")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  8192,
	WriteBufferSize: 8192,
	// Auth is handled later; for now allow any origin (CORS governs the REST API).
	CheckOrigin: func(r *http.Request) bool { return true },
}

// wsIn is a client -> server message.
type wsIn struct {
	Type string             `json:"type"`
	Op   *models.Annotation `json:"op,omitempty"`
	ID   string             `json:"id,omitempty"`
}

// WS keepalive timeouts. Package-level vars so tests can shrink them.
// A client that stops answering pings (dead tab, dropped network, half-open
// TCP) is dropped within ~wsPongWait instead of lingering in the room until
// the OS TCP keepalive gives up (~2h on Linux) — which used to leave ghost
// connections inflating the presence count.
var (
	wsPongWait   = 60 * time.Second
	wsPingPeriod = 30 * time.Second // must be < wsPongWait
	wsWriteWait  = 10 * time.Second
)

// HandleWS upgrades to WebSocket and joins the room for ?docId=.
// Protocol (JSON envelopes):
//
//	server -> client: welcome{clientId}, snapshot{ops}, op, delete{id}, presence{count}, pong, error
//	client -> server: op{op}, delete{id}, ping
func (s *Server) HandleWS(c *gin.Context) {
	docID, err := strconv.ParseUint(c.Query("docId"), 10, 64)
	if err != nil || docID == 0 {
		fail(c, http.StatusBadRequest, "query param docId must be a positive integer")
		return
	}
	var doc models.Document
	if err := s.db.Where("id = ? AND owner_id = ?", docID, userID(c)).First(&doc).Error; err != nil {
		fail(c, http.StatusNotFound, "document not found")
		return
	}
	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return // upgrade already wrote an error response
	}
	conn.SetReadLimit(sync.MaxEnvelopeBytes) // reject oversized client messages
	// Keepalive: browsers answer WS ping control frames automatically, so a
	// silently-dead peer (no close frame) fails the read deadline and the
	// deferred Unregister runs — presence self-corrects within ~wsPongWait.
	_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(wsPongWait))
	})
	done := make(chan struct{})
	defer close(done)
	// Re-verify the session token on every keepalive tick: upgrade-time auth
	// alone would let an expired or revoked token stream document updates
	// indefinitely. On failure the connection is closed, the read loop
	// unregisters the client, and the browser re-authenticates on reconnect.
	rawToken := s.sessionToken(c)
	go func() {
		ticker := time.NewTicker(wsPingPeriod)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				if rawToken != "" {
					if _, err := s.mw.VerifyToken(context.Background(), rawToken); err != nil {
						_ = conn.Close()
						return
					}
				}
				// WriteControl is safe concurrent with the write pump.
				if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(wsWriteWait)); err != nil {
					return // read loop will fail and unregister
				}
			}
		}
	}()

	client := sync.NewClient(conn)
	s.hub.Register(docID, client)
	defer func() {
		s.hub.Unregister(docID, client)
		s.hub.BroadcastPresence(docID)
	}()

	clientID := uuid.NewString()
	client.Send(sync.Envelope{Type: "welcome", ClientID: clientID, DocID: docID})
	snapshot, err := s.st.ListAnnotations(docID)
	if err != nil {
		client.Send(sync.Envelope{Type: "error", Error: "failed to load snapshot"})
		snapshot = nil
	}
	client.Send(sync.Envelope{Type: "snapshot", DocID: docID, Ops: snapshot})
	s.hub.BroadcastPresence(docID)

	for {
		var msg wsIn
		if err := conn.ReadJSON(&msg); err != nil {
			// tell the client why before dropping (e.g. message too large),
			// otherwise it reconnects and resends into the same limit forever
			if websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
				client.Send(sync.Envelope{Type: "error", Error: "message exceeds 256 KiB limit"})
			}
			return // client disconnected
		}
		switch msg.Type {
		case "ping":
			client.Send(sync.Envelope{Type: "pong"})
		case "op":
			if msg.Op == nil {
				client.Send(sync.Envelope{Type: "error", Error: "op message missing op"})
				continue
			}
			op := *msg.Op
			if op.ID == "" {
				op.ID = uuid.NewString()
			}
			if err := store.ValidateAnnotation(&op); err != nil {
				// include the op id so the client can roll back its optimistic op
				client.Send(sync.Envelope{Type: "error", Error: err.Error(), ID: op.ID})
				continue
			}
			op.DocID = docID
			op.UpdatedAt = time.Now().UTC()
			op.OwnerID = userID(c)
			if op.ClientID == "" {
				op.ClientID = userID(c)
			}
			if err := s.st.UpsertAnnotation(&op); err != nil {
				client.Send(sync.Envelope{Type: "error", Error: "failed to persist op"})
				continue
			}
			s.hub.Broadcast(docID, sync.Envelope{Type: "op", Op: &op, DocID: docID})
		case "delete":
			if msg.ID == "" {
				client.Send(sync.Envelope{Type: "error", Error: "delete message missing id"})
				continue
			}
			if _, err := s.st.DeleteAnnotation(docID, msg.ID); err != nil {
				client.Send(sync.Envelope{Type: "error", Error: "failed to delete"})
				continue
			}
			s.hub.Broadcast(docID, sync.Envelope{Type: "delete", ID: msg.ID, DocID: docID})
		default:
			client.Send(sync.Envelope{Type: "error", Error: "unknown message type " + msg.Type})
		}
	}
}
