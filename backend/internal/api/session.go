package api

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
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

// cookieAuthLift turns the HttpOnly session cookie into a Bearer header when
// no Authorization header is present, so the Tapu middleware (which only
// reads the header) authenticates cookie-based browser sessions. Explicit
// Bearer tokens keep working unchanged (API clients, tests, the WS ?token=).
func (s *Server) cookieAuthLift() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetHeader("Authorization") == "" {
			if ck, err := c.Cookie(s.cookieName); err == nil && ck != "" {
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
		ck, err := c.Cookie(s.cookieName)
		if err != nil || ck == "" {
			c.Next() // no cookie: AuthRequired will reject with 401 anyway
			return
		}
		if !hmac.Equal([]byte(c.GetHeader("X-CSRF-Token")), []byte(csrfFor(s.csrfSecret, ck))) {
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
