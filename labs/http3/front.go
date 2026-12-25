package main

import (
	"crypto/tls"
	"net/http"

	"github.com/quic-go/quic-go/http3"
)

// nginx가 앞에서 HTTP/3를 받고 뒤의 앱에는 HTTP/1.1로 넘기는 구성을 확인한다.
func runFront() error {
	cfg := clientTLS()
	cfg.ClientSessionCache = tls.NewLRUClientSessionCache(8)
	if err := withTicket(openH3With, cfg); err != nil {
		return err
	}
	calls := []struct {
		label, method, path string
		early               []string // 앞단이 이미 붙인 Early-Data
	}{
		{"0-RTT로 조회", http3.MethodGet0RTT, "/body?size=1", nil},
		{"0-RTT로 이름이 비슷한 경로", http3.MethodGet0RTT, "/body-delete", nil},
		{"0-RTT로 주문", http3.MethodGet0RTT, "/order", nil},
		{"핸드셰이크 뒤 주문", http.MethodGet, "/order", nil},
		{"앞단이 1을 붙인 주문", http.MethodGet, "/order", []string{"1"}},
		{"값이 두 번 온 주문", http.MethodGet, "/order", []string{"1", "1"}},
		{"이상한 값이 온 주문", http.MethodGet, "/order", []string{"0"}},
	}
	row("요청", "상태", "앱이 본 것")
	for _, call := range calls {
		c := openH3With(cfg)
		header := http.Header{}
		if call.early != nil {
			header["Early-Data"] = call.early
		}
		res, body, err := c.send(call.method, call.path, header)
		if err != nil {
			return err
		}
		c.close()
		row(call.label, res.StatusCode, body)
	}
	return nil
}
