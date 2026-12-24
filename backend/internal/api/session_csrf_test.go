package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestCSRFStableAcrossTokenRefresh guards the session-refresh integration:
// the CSRF token is bound to the stable sid cookie, so it keeps working when
// the SDK transparently rotates the access-token cookie mid-session. Before
// the sid cookie existed, CSRF was derived from the access token and every
// refresh invalidated the frontend's token (403 on the next mutation).
func TestCSRFStableAcrossTokenRefresh(t *testing.T) {
	srv, h := setup(t)
	doc := uploadPDF(t, h, nil)

	// Raw handler without the forced Bearer header, so cookieAuthLift runs.
	raw := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		srv.r.ServeHTTP(w, r)
	})

	put := func(accessToken, sid, csrf string) *httptest.ResponseRecorder {
		body := `{"scrollTop":10,"scrollLeft":20,"zoom":1}`
		req := httptest.NewRequest(http.MethodPut,
			"/api/documents/"+itoa(doc.ID)+"/position",
			strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: srv.cookieName, Value: accessToken})
		if sid != "" {
			req.AddCookie(&http.Cookie{Name: sidCookieName, Value: sid})
		}
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		w := httptest.NewRecorder()
		raw.ServeHTTP(w, req)
		return w
	}

	sid := "sid-abc-123"
	goodCSRF := csrfFor(srv.csrfSecret, sid)

	// 1. sid-based CSRF is accepted.
	if w := put("dev-token", sid, goodCSRF); w.Code != http.StatusOK {
		t.Fatalf("sid CSRF rejected: %d %s", w.Code, w.Body.String())
	}

	// 2. CSRF derived from the access token is NOT accepted when a sid
	// exists (the sid wins the derivation).
	tokenCSRF := csrfFor(srv.csrfSecret, "dev-token")
	if w := put("dev-token", sid, tokenCSRF); w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for token-derived CSRF with sid present, got %d", w.Code)
	}

	// 3. The refresh scenario: the access-token cookie rotates (new value)
	// while the sid and the frontend's CSRF token stay the same.
	if w := put("rotated-access-token", sid, goodCSRF); w.Code != http.StatusOK {
		t.Fatalf("CSRF broke after token rotation: %d %s", w.Code, w.Body.String())
	}

	// 4. Legacy session without a sid cookie falls back to the access-token
	// derivation (such sessions carry no refresh token, so it cannot stale).
	if w := put("dev-token", "", tokenCSRF); w.Code != http.StatusOK {
		t.Fatalf("legacy fallback rejected: %d %s", w.Code, w.Body.String())
	}

	// 5. A wrong CSRF token is still rejected.
	if w := put("dev-token", sid, "wrong"); w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong CSRF, got %d", w.Code)
	}
}

// TestLoginSetsSidCookie verifies the dev-mode login issues the stable
// session-id cookie alongside the session cookie.
func TestLoginSetsSidCookie(t *testing.T) {
	srv, _ := setup(t)

	req := httptest.NewRequest(http.MethodGet, "/auth/login?return_to=/editor/1", nil)
	w := httptest.NewRecorder()
	srv.r.ServeHTTP(w, req)

	if w.Code != http.StatusFound {
		t.Fatalf("expected 302, got %d", w.Code)
	}
	var sidFound bool
	for _, ck := range w.Result().Cookies() {
		if ck.Name == sidCookieName && ck.Value != "" {
			sidFound = true
		}
	}
	if !sidFound {
		t.Fatal("login did not set the sid cookie")
	}
}
