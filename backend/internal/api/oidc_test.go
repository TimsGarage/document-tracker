package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestCookieSessionFlow covers the backend-for-frontend flow in dev mode:
// /auth/login sets the HttpOnly cookie, /auth/me returns the session + CSRF
// token, mutations via cookie require X-CSRF-Token, bearer requests do not.
func TestCookieSessionFlow(t *testing.T) {
	srv, _ := setup(t)
	srv.cfg.FrontendURL = "https://documents.timsalokat.dev"
	r := srv.Router()

	// 1. login redirects and sets the session cookie
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/auth/login?return_to=/editor/1", nil))
	if rec.Code != http.StatusFound {
		t.Fatalf("login: got %d, want 302", rec.Code)
	}
	// After login the browser must land on the FRONTEND origin, not the API host.
	if loc := rec.Header().Get("Location"); loc != "https://documents.timsalokat.dev/editor/1" {
		t.Fatalf("login redirect: got %q, want frontend origin + path", loc)
	}
	var cookie *http.Cookie
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == srv.cookieName {
			cookie = ck
		}
	}
	if cookie == nil || !cookie.HttpOnly {
		t.Fatalf("login: session cookie missing or not HttpOnly: %+v", rec.Result().Cookies())
	}

	// 2. /auth/me with only the cookie returns the dev user + csrf token
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/auth/me", nil)
	req.AddCookie(cookie)
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("me: got %d body=%s", rec.Code, rec.Body.String())
	}
	var me struct {
		Authenticated bool `json:"authenticated"`
		User          struct {
			Sub      string `json:"sub"`
			Username string `json:"preferred_username"`
		} `json:"user"`
		CSRFToken string `json:"csrfToken"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil {
		t.Fatalf("me: bad json: %v", err)
	}
	if !me.Authenticated || me.User.Sub == "" || me.CSRFToken == "" {
		t.Fatalf("me: unexpected body %s", rec.Body.String())
	}

	// 3. cookie-authenticated mutation without CSRF token -> 403
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/tags", strings.NewReader(`{"name":"x"}`))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(cookie)
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("mutation without csrf: got %d, want 403", rec.Code)
	}

	// 4. same mutation with the CSRF token -> 200
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/tags", strings.NewReader(`{"name":"x"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CSRF-Token", me.CSRFToken)
	req.AddCookie(cookie)
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK && rec.Code != http.StatusCreated {
		t.Fatalf("mutation with csrf: got %d body=%s", rec.Code, rec.Body.String())
	}

	// 5. bearer token still works without CSRF (backward compatible)
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/tags", strings.NewReader(`{"name":"y"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+testToken)
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK && rec.Code != http.StatusCreated {
		t.Fatalf("bearer mutation: got %d body=%s", rec.Code, rec.Body.String())
	}

	// 6. anonymous /auth/me -> 401
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/auth/me", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous me: got %d, want 401", rec.Code)
	}
}
