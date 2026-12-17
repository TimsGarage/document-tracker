package api

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

func respond(c *gin.Context, code int, v any) {
	c.JSON(code, v)
}

func fail(c *gin.Context, code int, msg string) {
	c.JSON(code, gin.H{"error": msg})
}

// rateLimiter is a tiny per-user token bucket for the write-ish PUT endpoints.
type rateLimiter struct {
	mu     sync.Mutex
	tokens map[string]float64
	last   map[string]time.Time
}

var putLimiter = &rateLimiter{tokens: map[string]float64{}, last: map[string]time.Time{}}

// allow reports whether the user may do one more PUT now (burst 20, refill 5/s).
func (l *rateLimiter) allow(user string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	tok, ok := l.tokens[user]
	if !ok {
		tok = 20 // new user starts with a full burst
	} else {
		tok += now.Sub(l.last[user]).Seconds() * 5 // refill
	}
	if tok > 20 {
		tok = 20
	}
	if tok < 1 {
		l.tokens[user] = tok
		l.last[user] = now
		return false
	}
	l.tokens[user] = tok - 1
	l.last[user] = now
	return true
}

// limitPut is middleware for per-user write endpoints.
func limitPut() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !putLimiter.allow(userID(c)) {
			fail(c, http.StatusTooManyRequests, "rate limited")
			c.Abort()
			return
		}
		c.Next()
	}
}

// parseID parses a uint64 path param, writing a 400 on failure.
func parseID(c *gin.Context, name string) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param(name), 10, 64)
	if err != nil || id == 0 {
		fail(c, http.StatusBadRequest, "invalid "+name+": must be a positive integer")
		return 0, false
	}
	return id, true
}
