package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestPrivateStatsAuthorization(t *testing.T) {
	t.Setenv("STATS_OWNER_EMAIL", "owner@example.test")
	srv := httptest.NewServer(privateStats(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})))
	defer srv.Close()

	tests := []struct {
		name   string
		remote string
		header http.Header
		want   int
	}{
		{name: "localhost", remote: "127.0.0.1:1234", want: http.StatusNoContent},
		{name: "IPv6 localhost", remote: "[::1]:1234", want: http.StatusNoContent},
		{name: "local reverse proxy XFF", remote: "127.0.0.1:1234", header: http.Header{"X-Forwarded-For": {"127.0.0.1"}}, want: http.StatusNoContent},
		{name: "localhost cannot spoof identity", remote: "127.0.0.1:1234", header: http.Header{"X-Exedev-Email": {"owner@example.test"}}, want: http.StatusNotFound},
		{name: "owner proxy", remote: "10.0.0.2:1234", header: http.Header{"X-Forwarded-For": {"198.51.100.3"}, "X-Exedev-Email": {"Owner@Example.Test"}}, want: http.StatusNoContent},
		{name: "other proxy user", remote: "10.0.0.2:1234", header: http.Header{"X-Forwarded-For": {"198.51.100.3"}, "X-Exedev-Email": {"other@example.test"}}, want: http.StatusNotFound},
		{name: "anonymous proxy", remote: "10.0.0.2:1234", header: http.Header{"X-Forwarded-For": {"198.51.100.3"}}, want: http.StatusNotFound},
		{name: "direct remote spoof", remote: "198.51.100.3:1234", header: http.Header{"X-Forwarded-For": {"198.51.100.3"}, "X-Exedev-Email": {"owner@example.test"}}, want: http.StatusNotFound},
		{name: "remote forwarded header", remote: "127.0.0.1:1234", header: http.Header{"Forwarded": {"for=198.51.100.3"}}, want: http.StatusNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/stats", nil)
			r.RemoteAddr = tt.remote
			r.Header = tt.header
			w := httptest.NewRecorder()
			privateStats(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })).ServeHTTP(w, r)
			if w.Code != tt.want {
				t.Fatalf("status = %d, want %d", w.Code, tt.want)
			}
		})
	}

	// Exercise the actual listener construction as well as the authorization predicate.
	resp, err := http.Get(srv.URL + "/stats")
	if err != nil || resp.StatusCode != http.StatusNoContent {
		t.Fatalf("real localhost listener: %v, %#v", err, resp)
	}
	resp.Body.Close()
}

func TestPrivateStatsRemoteIPCannotClaimLoopback(t *testing.T) {
	t.Setenv("STATS_OWNER_EMAIL", "owner@example.test")
	for _, remote := range []string{"203.0.113.10:1234", "[2001:db8::1]:1234"} {
		r := httptest.NewRequest(http.MethodGet, "/stats", nil)
		r.RemoteAddr = remote
		if localRequest(r) || ownerRequest(r) {
			t.Fatalf("remote address %s passed private dashboard guard", remote)
		}
	}
}

func TestPrivateStatsRequiresConfiguredOwner(t *testing.T) {
	t.Setenv("STATS_OWNER_EMAIL", "")
	r := httptest.NewRequest(http.MethodGet, "/stats", nil)
	r.RemoteAddr = "10.0.0.2:1234"
	r.Header.Set("X-Forwarded-For", "198.51.100.3")
	r.Header.Set("X-ExeDev-Email", "owner@example.test")
	if ownerRequest(r) {
		t.Fatal("missing owner configuration must fail closed")
	}
}

func TestWebSocketFrameLimits(t *testing.T) {
	now := time.Now()
	l := newFrameLimit(3, time.Second, now)
	for i := 0; i < 3; i++ {
		if !l.allow(now) {
			t.Fatalf("normal burst frame %d rejected", i)
		}
	}
	if l.allow(now) {
		t.Fatal("sustained flood not rejected")
	}
	if !l.allow(now.Add(2 * time.Second)) {
		t.Fatal("limiter did not recover after idle")
	}

	srv, _ := testServer(t)
	tv := dial(t, srv, "/ws/tv")
	room := read(t, tv)
	code := room["code"].(string)

	// A normal-sized burst is relayed with exactly the existing wire format.
	p := dial(t, srv, "/ws/pad?code="+code)
	joined := read(t, p)
	if joined["t"] != "joined" {
		t.Fatalf("join: %v", joined)
	}
	read(t, tv) // join
	for i := 0; i < 20; i++ {
		write(t, p, `{"t":"in","b":1}`)
		m := read(t, tv)
		if m["t"] != "pad" || m["m"].(map[string]any)["b"] != 1.0 {
			t.Fatalf("ordinary input changed: %v", m)
		}
	}
	for i := 0; i < padFrameBurst+2; i++ {
		if err := p.Write(context.Background(), websocket.MessageText, []byte(`{"t":"in","b":0}`)); err != nil {
			break
		}
	}
	for read(t, tv)["t"] != "leave" {
	}
}
