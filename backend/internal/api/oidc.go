package api

import (
	"crypto/hmac"
	"crypto/tls"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	tapuoidc "github.com/timsgarage/tapu/sdk/go/oidc"

	"github.com/gin-gonic/gin"
)

// redirectRewriter rewrites same-origin redirect targets to the frontend
// origin, so after the OAuth callback (which runs on the API host) the
// browser lands back on the frontend, not on the API.
type redirectRewriter struct {
	gin.ResponseWriter
	frontend string
}

func (w *redirectRewriter) WriteHeader(code int) {
	if w.frontend != "" && code >= 300 && code < 400 {
		if loc := w.Header().Get("Location"); strings.HasPrefix(loc, "/") && !strings.HasPrefix(loc, "//") {
			w.Header().Set("Location", w.frontend+loc)
		}
	}
	w.ResponseWriter.WriteHeader(code)
}

// frontendOrigin returns the public frontend origin. When FRONTEND_URL is set
// to a real host it wins; when unset/localhost (local + LAN testing) it is
// derived from the request's Host header, so an iPad opening the laptop's IP
// is redirected back to the laptop, not to its own localhost.
func (s *Server) frontendOrigin(c *gin.Context) string {
	if u := s.cfg.FrontendURL; u != "" && !isLocalhostURL(u) {
		return u
	}
	host := c.Request.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	scheme := "http"
	if c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	port := os.Getenv("FRONTEND_PORT")
	if port == "" {
		port = "5173"
	}
	return scheme + "://" + host + ":" + port
}

func isLocalhostURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
}

// postLoginLocation maps a sanitized path to the final redirect target.
func (s *Server) postLoginLocation(c *gin.Context, path string) string {
	if s.cfg.FrontendURL != "" && !isLocalhostURL(s.cfg.FrontendURL) {
		return s.cfg.FrontendURL + path
	}
	if s.cfg.FrontendURL == "" {
		return path // same-origin setup: keep the redirect relative
	}
	return s.frontendOrigin(c) + path
}

// forwardedProtoTLS lets the SDK mark cookies Secure when TLS is terminated
// by a reverse proxy (the Go server itself sees plain HTTP). The SDK sets
// Secure based on r.TLS != nil.
func forwardedProtoTLS() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetHeader("X-Forwarded-Proto") == "https" && c.Request.TLS == nil {
			c.Request.TLS = &tls.ConnectionState{}
		}
		c.Next()
	}
}

// Login handles GET /auth/login. In production it redirects to Tapu's
// /oauth/authorize (the backend is the confidential OAuth client); in dev
// mode it sets the dev session cookie directly.
func (s *Server) Login(c *gin.Context) {
	returnTo := tapuoidc.SanitizeRedirect(c.Query("return_to"))
	if c.Query("redirect") != "" {
		returnTo = tapuoidc.SanitizeRedirect(c.Query("redirect"))
	}
	if s.oidcClient == nil {
		// Dev mode: no Tapu server — issue the dev session cookie directly.
		c.SetCookie(s.cookieName, "dev-token", int((24 * time.Hour).Seconds()), "/", "", false, true)
		if sid, err := newSessionID(); err == nil {
			c.SetCookie(sidCookieName, sid, sidMaxAge, "/", "", false, true)
		}
		c.Redirect(http.StatusFound, s.postLoginLocation(c, returnTo))
		return
	}
	// The SDK handler reads the "redirect" query param; the frontend SDK
	// sends "return_to" — map it over.
	if rt := c.Query("return_to"); rt != "" {
		q := c.Request.URL.Query()
		q.Set("redirect", rt)
		c.Request.URL.RawQuery = q.Encode()
	}
	s.oidcClient.LoginHandler(c.Writer, c.Request)
}

// Callback handles GET /auth/callback — the redirect URI registered in Tapu.
// The SDK exchanges the code (confidential client + PKCE) and sets the
// HttpOnly session cookie.
func (s *Server) Callback(c *gin.Context) {
	if s.oidcClient == nil {
		c.Redirect(http.StatusFound, s.postLoginLocation(c, "/"))
		return
	}
	// Mobile browsers (iOS ITP etc.) sometimes drop the SDK's state cookie
	// on the cross-site redirect back from Tapu, which would surface as a bare
	// "Missing OAuth state" error page. Self-heal ONCE: restart the login flow
	// with a short-lived marker cookie; if the state cookie is still missing on
	// the next callback, show a real error instead of looping forever.
	if _, err := c.Cookie("tapu_oauth_state"); err != nil {
		if _, retry := c.Cookie("doc_login_retry"); retry != nil {
			fail(c, http.StatusBadRequest, "login failed: OAuth state cookie was not stored by the browser (third-party cookies blocked?). Allow cookies for this site and try again.")
			return
		}
		c.SetCookie("doc_login_retry", "1", 120, "/", "", false, true)
		returnTo := c.Query("return_to")
		if returnTo == "" {
			returnTo = s.postLoginLocation(c, "/")
		}
		c.Redirect(http.StatusFound, "/auth/login?return_to="+url.QueryEscape(returnTo))
		return
	}
	// The SDK redirects to the path stored in the OAuth state cookie; when
	// the frontend lives on another host, rewrite that redirect to it.
	if s.cfg.FrontendURL != "" {
		c.Writer = &redirectRewriter{ResponseWriter: c.Writer, frontend: s.frontendOrigin(c)}
	}
	// Stable per-session id for CSRF derivation — set before the SDK writes
	// its cookies and the redirect, so all Set-Cookie headers go out together.
	if sid, err := newSessionID(); err == nil {
		c.SetCookie(sidCookieName, sid, sidMaxAge, "/", "", s.cfg.CookieSecure || c.Request.TLS != nil, true)
	}
	s.oidcClient.CallbackHandler(c.Writer, c.Request)
}

// Logout handles POST /auth/logout. Cookie-based logouts must present the
// CSRF token (same rule as API mutations); it clears the session cookie.
func (s *Server) Logout(c *gin.Context) {
	if v, ok := c.Get(cookieAuthKey); ok && v.(bool) {
		if !hmac.Equal([]byte(c.GetHeader("X-CSRF-Token")), []byte(csrfFor(s.csrfSecret, s.sessionKey(c)))) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "invalid_csrf_token"})
			return
		}
	}
	// Clear the sid cookie before the SDK writes its 204 (headers lock on
	// first write); the SDK also revokes the refresh token server-side.
	c.SetCookie(sidCookieName, "", -1, "/", "", s.cfg.CookieSecure || c.Request.TLS != nil, true)
	if s.oidcClient != nil {
		s.oidcClient.LogoutHandler(c.Writer, c.Request) // clears cookie, 204
		return
	}
	c.SetCookie(s.cookieName, "", -1, "/", "", false, true)
	c.Status(http.StatusNoContent)
}

// MeSession handles GET /auth/me for the frontend SDK: returns the session
// user plus the CSRF token the browser must send on mutations. 401 when
// unauthenticated (the SDK maps that to "logged out").
func (s *Server) MeSession(c *gin.Context) {
	raw := s.sessionToken(c)
	if raw == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthenticated"})
		return
	}
	claims, err := s.mw.VerifyToken(c.Request.Context(), raw)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid_token", "message": err.Error()})
		return
	}
	expiresAt := ""
	if claims.ExpiresAt != nil {
		expiresAt = claims.ExpiresAt.Format(time.RFC3339)
	}
	// CSRF is bound to the stable sid cookie so it survives transparent
	// access-token refreshes; fall back to the raw token for cookieless
	// (bearer) callers.
	key := s.sessionKey(c)
	if key == "" {
		key = raw
	}
	c.JSON(http.StatusOK, gin.H{
		"authenticated": true,
		"user": gin.H{
			"sub":                claims.Subject,
			"preferred_username": claims.Username,
			"scope":              claims.Scope,
			"sessionExpiresAt":   expiresAt,
		},
		"csrfToken": csrfFor(s.csrfSecret, key),
	})
}
