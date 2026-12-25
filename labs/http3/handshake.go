package main

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/quic-go/quic-go/http3"
)

const handshakeRuns = 5

type entry struct {
	label  string
	resume bool
	method string
	open   func(*tls.Config) *client
}

// 이전 연결에서 세션 티켓을 받아 둔다.
func withTicket(open func(*tls.Config) *client, cfg *tls.Config) error {
	c := open(cfg)
	defer c.close()
	if _, err := c.get("/body?size=100"); err != nil {
		return err
	}
	time.Sleep(300 * time.Millisecond)
	return nil
}

type handshakeResult struct {
	took     time.Duration
	resumed  bool
	accepted bool // 서버가 0-RTT를 받아들인 연결인지
	early    bool // 요청이 핸드셰이크가 끝나기 전에 서버에 왔는지
}

func (c *client) usedEarlyData() (bool, error) {
	if c.quic == nil {
		return false, nil
	}
	conn := c.quic.Load()
	select {
	case <-conn.HandshakeComplete():
		return conn.ConnectionState().Used0RTT, nil
	case <-time.After(requestLimit):
		return false, errors.New("핸드셰이크가 끝나지 않음")
	}
}

func (c *client) resumed(res *http.Response) bool {
	if c.quic == nil {
		return res.TLS.DidResume
	}
	return c.quic.Load().ConnectionState().TLS.DidResume
}

func firstResponse(e entry) (handshakeResult, error) {
	cfg := clientTLS()
	cfg.ClientSessionCache = tls.NewLRUClientSessionCache(8)
	if e.resume {
		if err := withTicket(e.open, cfg); err != nil {
			return handshakeResult{}, err
		}
	}
	c := e.open(cfg)
	defer c.close()
	start := time.Now()
	res, body, err := c.send(e.method, "/early", nil)
	if err != nil {
		return handshakeResult{}, err
	}
	took := time.Since(start)
	if res.StatusCode != http.StatusOK {
		return handshakeResult{}, fmt.Errorf("상태 코드 %d", res.StatusCode)
	}
	accepted, err := c.usedEarlyData()
	return handshakeResult{took, c.resumed(res), accepted, body == "true"}, err
}

func count(results []handshakeResult, is func(handshakeResult) bool) string {
	n := 0
	for _, r := range results {
		if is(r) {
			n++
		}
	}
	return fmt.Sprintf("%d/%d", n, len(results))
}

func runHandshake() error {
	if err := joinAsClient(); err != nil {
		return err
	}
	if _, err := control("/net?oneway=50&loss=0"); err != nil {
		return err
	}
	entries := []entry{
		{"H2 새 연결", false, http.MethodGet, openH2With},
		{"H2 세션 재개", true, http.MethodGet, openH2With},
		{"H3 새 연결", false, http.MethodGet, openH3With},
		{"H3 세션 재개", true, http.MethodGet, openH3With},
		{"H3 0-RTT", true, http3.MethodGet0RTT, openH3With},
	}
	fmt.Printf("RTT 100ms, 연결 시작부터 응답 끝까지, %d번\n\n", handshakeRuns)
	row("연결", "중앙값", "범위", "재개", "수락", "먼저 옴")
	for _, e := range entries {
		var times []time.Duration
		var results []handshakeResult
		for range handshakeRuns {
			r, err := firstResponse(e)
			if err != nil {
				return fmt.Errorf("%s: %w", e.label, err)
			}
			times = append(times, r.took)
			results = append(results, r)
		}
		row(e.label, ms(median(times)), spread(times),
			count(results, func(r handshakeResult) bool { return r.resumed }),
			count(results, func(r handshakeResult) bool { return r.accepted }),
			count(results, func(r handshakeResult) bool { return r.early }))
	}
	return nil
}
