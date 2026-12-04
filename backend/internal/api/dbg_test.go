package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDbgWS(t *testing.T) {
	_, srv, _ := wsTestServer(t)
	req := httptest.NewRequest(http.MethodGet, "/api/auth/me?token="+testToken, nil)
	rec := httptest.NewRecorder()
	srv.r.ServeHTTP(rec, req)
	t.Logf("me via query token: status=%d body=%s", rec.Code, rec.Body.String())
}
