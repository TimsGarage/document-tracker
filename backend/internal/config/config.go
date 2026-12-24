package config

import (
	"os"
	"strings"
)

// Config holds runtime configuration. Everything is environment driven so the
// same binary works in dev and inside docker compose.
type Config struct {
	Port        string // HTTP listen port, default 8080
	DataDir     string // where the sqlite db and uploaded PDFs live, default ./data
	DBDriver    string // "sqlite" (default) or "postgres"
	DatabaseURL string // DSN; defaults derived from DataDir for sqlite
	CORSOrigin  string // Access-Control-Allow-Origin value, default *
	// Tapu IAM settings. When TapuIssuerURL is empty, TapuDevMode is forced on
	// (local development only — the SDK refuses dev mode when APP_ENV=production).
	TapuIssuerURL string // base URL of the Tapu IAM server, e.g. https://auth.example.com
	TapuAudience  string // expected audience of access tokens
	TapuDevMode   bool   // accept any bearer token with dev claims (dev only)
	// Confidential OAuth client used by the backend-for-frontend flow
	// (login/callback/logout endpoints). Only needed when TapuDevMode is off.
	TapuClientID     string // OAuth client id registered in Tapu (confidential)
	TapuClientSecret string // client secret (HTTP Basic at the token endpoint)
	TapuRedirectURI  string // e.g. https://app.example.com/auth/callback (backend URL)
	TapuCookieName   string // HttpOnly session cookie holding the access token
	// FrontendURL is the public origin of the web frontend. After the OAuth
	// callback (which happens on the API host) the browser is redirected back
	// to this origin. Empty = redirect to a relative path (same-origin setups).
	FrontendURL string
	// CSRFSecret signs the per-session CSRF tokens (HMAC key). If empty, a
	// random key is generated at startup (single-instance deployments only).
	CSRFSecret string
	// CookieSecure forces the Secure attribute on session cookies. Default:
	// true when the Tapu issuer URL is https, overridable via COOKIE_SECURE.
	// Needed behind TLS-terminating proxies where r.TLS is always nil.
	CookieSecure bool
}

func Load() *Config {
	return &Config{
		Port:             getenv("PORT", "8080"),
		DataDir:          getenv("DATA_DIR", "./data"),
		DBDriver:         getenv("DB_DRIVER", "sqlite"),
		DatabaseURL:      os.Getenv("DATABASE_URL"),
		CORSOrigin:       strings.TrimRight(getenv("CORS_ORIGIN", "*"), "/"),
		TapuIssuerURL:    os.Getenv("TAPU_ISSUER_URL"),
		TapuAudience:     os.Getenv("TAPU_AUDIENCE"),
		TapuDevMode:      getenv("TAPU_DEV_MODE", "") == "true" || os.Getenv("TAPU_ISSUER_URL") == "",
		TapuClientID:     os.Getenv("TAPU_CLIENT_ID"),
		TapuClientSecret: os.Getenv("TAPU_CLIENT_SECRET"),
		TapuRedirectURI:  os.Getenv("TAPU_REDIRECT_URI"),
		TapuCookieName:   getenv("TAPU_COOKIE_NAME", "documentos_auth"),
		FrontendURL:      strings.TrimRight(os.Getenv("FRONTEND_URL"), "/"),
		CSRFSecret:       os.Getenv("CSRF_SECRET"),
		CookieSecure: os.Getenv("COOKIE_SECURE") == "true" ||
			strings.HasPrefix(os.Getenv("TAPU_ISSUER_URL"), "https://"),
	}
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
