package api

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"log"
	"net/http"
	"strings"

	"documentos/backend/internal/config"

	"github.com/gin-gonic/gin"
	tapuoidc "github.com/timsgarage/tapu/sdk/go/oidc"
)

// newOIDCClient builds the confidential OAuth2/OIDC client used for the
// backend-for-frontend flow. Returns nil in dev mode (no Tapu server).
func newOIDCClient(cfg *config.Config) (*tapuoidc.Client, error) {
	if cfg.TapuDevMode || cfg.TapuIssuerURL == "" {
		return nil, nil
	}
	return tapuoidc.NewClient(tapuoidc.Config{
		IssuerURL:    cfg.TapuIssuerURL,
		ClientID:     cfg.TapuClientID,
		ClientSecret: cfg.TapuClientSecret, // confidential client: HTTP Basic at /oauth/token
		Audience:     cfg.TapuAudience,
		RedirectURI:  cfg.TapuRedirectURI,
		CookieName:   cfg.TapuCookieName,
		// TLS is terminated at the proxy on /api routes, so r.TLS is nil
		// there — force Secure cookies explicitly.
		SecureCookies: cfg.CookieSecure,
	})
}

// csrfSecret returns the HMAC key for per-session CSRF tokens, generating a
// random one when CSRF_SECRET is not configured (single-instance dev only).
func csrfSecret(cfg *config.Config) []byte {
	if cfg.CSRFSecret != "" {
		return []byte(cfg.CSRFSecret)
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		panic("csrf secret: " + err.Error())
	}
	return key
}

// csrfFor derives the CSRF token bound to a session (access token) value.
func csrfFor(secret []byte, rawToken string) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(rawToken))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// cookieAuthKey marks requests authenticated via the session cookie (as
// opposed to an explicit Bearer header) so CSRF enforcement can tell them
// apart.
const cookieAuthKey = "documentos-cookie-auth"

// sidCookieName is a stable per-session identifier cookie. Unlike the access
// token it does not rotate when the SDK transparently refreshes an expired
// token, so CSRF tokens derived from it stay valid across refreshes.
const sidCookieName = "documentos_sid"

// sidMaxAge keeps the sid cookie alive as long as a refresh chain can live
// (Tapu caps refresh families at 30 days absolute). 30*24*60*60 seconds.
const sidMaxAge = 30 * 24 * 60 * 60

// newSessionID returns a random per-session identifier for the sid cookie.
func newSessionID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// sessionKey returns the stable value CSRF tokens are bound to: the sid
// cookie when present (survives token refresh), otherwise the access-token
// cookie (legacy sessions created before the sid cookie existed — those
// carry no refresh token either, so their CSRF cannot go stale).
func (s *Server) sessionKey(c *gin.Context) string {
	if sid, err := c.Cookie(sidCookieName); err == nil && sid != "" {
		return sid
	}
	if ck, err := c.Cookie(s.cookieName); err == nil {
		return ck
	}
	return ""
}

// cookieAuthLift turns the HttpOnly session cookie into a Bearer header when
// no Authorization header is present, so the Tapu middleware (which only
// reads the header) authenticates cookie-based browser sessions. Explicit
// Bearer tokens keep working unchanged (API clients, tests, the WS ?token=).
//
// In production (oidcClient != nil) the SDK's SessionToken is used: it
// verifies the access token and transparently refreshes an expired one
// through the refresh-token cookie, writing the rotated pair back to the
// response — sessions no longer die at the access-token TTL. In dev mode
// (no Tapu server) the cookie is read directly.
func (s *Server) cookieAuthLift() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetHeader("Authorization") == "" {
			// WebSocket handshakes must NOT refresh: browsers ignore Set-Cookie
			// on the 101 Switching Protocols response, so a refresh here rotates
			// the refresh token server-side while the browser keeps the stale
			// one — the next REST refresh then replays it and can revoke the
			// whole family. Handshakes lift the existing cookie only; REST calls
			// (normal 200 responses, where Set-Cookie reliably sticks) do the
			// refreshing, and the offline poll heals the cookie jar within ~2s.
			if strings.EqualFold(c.GetHeader("Upgrade"), "websocket") {
				if ck, err := c.Cookie(s.cookieName); err == nil && ck != "" {
					c.Request.Header.Set("Authorization", "Bearer "+ck)
					c.Set(cookieAuthKey, true)
				}
			} else if s.oidcClient != nil {
				token, err := s.oidcClient.SessionToken(c.Writer, c.Request)
				if err != nil {
					// refresh transport/server failure: treat as no session
					// rather than failing the request mid-chain
					log.Printf("session refresh failed: %v", err)
				} else if token != "" {
					c.Request.Header.Set("Authorization", "Bearer "+token)
					c.Set(cookieAuthKey, true) // ambient cookie auth (CSRF applies)
				}
			} else if ck, err := c.Cookie(s.cookieName); err == nil && ck != "" {
				c.Request.Header.Set("Authorization", "Bearer "+ck)
				c.Set(cookieAuthKey, true) // mark as ambient cookie auth (CSRF applies)
			}
		}
		c.Next()
	}
}

// requireCSRF enforces the X-CSRF-Token header on state-changing requests
// that authenticate via the session cookie. Bearer-token requests (API
// clients, tests) are exempt — they are not ambient-credential requests.
func (s *Server) requireCSRF() gin.HandlerFunc {
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			c.Next()
			return
		}
		if v, ok := c.Get(cookieAuthKey); !ok || !v.(bool) {
			c.Next() // explicit bearer token or no cookie: not a cookie session
			return
		}
		key := s.sessionKey(c)
		if key == "" {
			c.Next() // no cookie: AuthRequired will reject with 401 anyway
			return
		}
		if !hmac.Equal([]byte(c.GetHeader("X-CSRF-Token")), []byte(csrfFor(s.csrfSecret, key))) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "invalid_csrf_token"})
			return
		}
		c.Next()
	}
}

// sessionToken returns the raw token from the Authorization header or the
// session cookie.
func (s *Server) sessionToken(c *gin.Context) string {
	if h := c.GetHeader("Authorization"); strings.HasPrefix(h, "Bearer ") {
		return strings.TrimPrefix(h, "Bearer ")
	}
	if ck, err := c.Cookie(s.cookieName); err == nil {
		return ck
	}
	return ""
}
