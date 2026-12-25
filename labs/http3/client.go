package main

import (
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
)

const requestLimit = 20 * time.Second

var (
	serverHost = os.Getenv("SERVER")
	routerHost = os.Getenv("ROUTER")
)

type closer interface {
	http.RoundTripper
	CloseIdleConnections()
}

type client struct {
	name  string
	proto int
	rt    closer
	dials *atomic.Int32 // 새로 맺은 연결의 수
	quic  *atomic.Pointer[quic.Conn]
	// 연결을 닫기 전에 한 번 부른다.
	inspect func() error
}

func clientTLS() *tls.Config {
	// 실험용 자체 서명 인증서라 검증을 끈다. 운영 코드에는 쓰지 않는다.
	return &tls.Config{InsecureSkipVerify: true, ServerName: "shop.test"}
}

func openTCP(name string, proto, conns int, cfg *tls.Config) *client {
	protocols := &http.Protocols{}
	protocols.SetHTTP1(proto == 1)
	protocols.SetHTTP2(proto == 2)
	dials := &atomic.Int32{}
	dial := func(ctx context.Context, network, addr string) (net.Conn, error) {
		dials.Add(1)
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	return &client{name: name, proto: proto, dials: dials, rt: &http.Transport{
		DialContext:     dial,
		TLSClientConfig: cfg, Protocols: protocols,
		MaxConnsPerHost: conns, MaxIdleConnsPerHost: conns,
		HTTP2: &http.HTTP2Config{
			MaxReceiveBufferPerStream:     streamWindow - 1,
			MaxReceiveBufferPerConnection: 16 * streamWindow,
		},
	}}
}

func quicConfig() *quic.Config {
	return &quic.Config{
		InitialStreamReceiveWindow: streamWindow, MaxStreamReceiveWindow: streamWindow,
		InitialConnectionReceiveWindow: 16 * streamWindow, MaxConnectionReceiveWindow: 16 * streamWindow,
	}
}

type dialer func(ctx context.Context, addr string, t *tls.Config, q *quic.Config) (*quic.Conn, error)

func openQUIC(cfg *tls.Config, config *quic.Config, dial dialer) *client {
	c := &client{name: "H3", proto: 3, dials: &atomic.Int32{}, quic: &atomic.Pointer[quic.Conn]{}}
	c.rt = &http3.Transport{TLSClientConfig: cfg, QUICConfig: config,
		Dial: func(ctx context.Context, addr string, t *tls.Config, q *quic.Config) (*quic.Conn, error) {
			c.dials.Add(1)
			conn, err := dial(ctx, addr, t, q)
			c.quic.Store(conn)
			return conn, err
		}}
	return c
}

func openH2With(cfg *tls.Config) *client { return openTCP("H2", 2, 1, cfg) }
func openH3With(cfg *tls.Config) *client { return openQUIC(cfg, quicConfig(), quic.DialAddrEarly) }
func openH2() *client                    { return openH2With(clientTLS()) }
func openH3() *client                    { return openH3With(clientTLS()) }

func (c *client) close() {
	if t, ok := c.rt.(io.Closer); ok {
		t.Close()
		return
	}
	c.rt.CloseIdleConnections()
}

func (c *client) do(method, path string) (int, string, error) {
	res, body, err := c.send(method, path, nil)
	if err != nil {
		return 0, "", err
	}
	return res.StatusCode, body, nil
}

func (c *client) send(method, path string, header http.Header) (*http.Response, string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), requestLimit)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, "https://"+serverHost+path, nil)
	if err != nil {
		return nil, "", err
	}
	if header != nil {
		req.Header = header
	}
	res, err := c.rt.RoundTrip(req)
	if err != nil {
		return nil, "", err
	}
	defer res.Body.Close()
	if res.ProtoMajor != c.proto {
		return nil, "", fmt.Errorf("HTTP/%d를 기대했지만 %s", c.proto, res.Proto)
	}
	body, err := io.ReadAll(res.Body)
	return res, string(body), err
}

func (c *client) get(path string) (string, error) {
	status, body, err := c.do(http.MethodGet, path)
	if err == nil && status != http.StatusOK {
		err = fmt.Errorf("%s: %d", path, status)
	}
	return body, err
}

// 요청을 한꺼번에 시작하고, 시작부터 각 응답의 본문을 다 받을 때까지의 시간을 돌려준다.
func (c *client) together(paths []string) ([]time.Duration, error) {
	times := make([]time.Duration, len(paths))
	errs := make([]error, len(paths))
	var group sync.WaitGroup
	start := time.Now()
	for i, path := range paths {
		group.Go(func() {
			_, errs[i] = c.get(path)
			times[i] = time.Since(start)
		})
	}
	group.Wait()
	for _, err := range errs {
		if err != nil {
			return times, err
		}
	}
	return times, nil
}

func fetch(url string) (string, error) {
	// 주소를 바꾸는 실험에서 옛 주소의 연결을 다시 쓰지 않게 한다.
	c := http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	res, err := c.Get(url)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err == nil && res.StatusCode != http.StatusOK {
		err = fmt.Errorf("%s: %s", url, body)
	}
	return strings.TrimSpace(string(body)), err
}

func control(format string, args ...any) (string, error) {
	return fetch("http://" + routerHost + ":8080" + fmt.Sprintf(format, args...))
}

func controlNumber(path string) (int, error) {
	text, err := control("%s", path)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(text)
}

func joinAsClient() error {
	if err := oneSegment("eth0"); err != nil {
		return err
	}
	// 작은 요청 24개를 한꺼번에 보낼 수 있게, 처음 혼잡 창을 quic-go와 같은 32로 맞춘다.
	_, err := run("ip", "route", "replace", os.Getenv("FAR"), "via", routerHost, "initcwnd", "32")
	return err
}

// 본문을 모으지 않고 버린다.
func (c *client) discard(path string) error {
	req, err := http.NewRequest(http.MethodGet, "https://"+serverHost+path, nil)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	res, err := c.rt.RoundTrip(req.WithContext(ctx))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	_, err = io.Copy(io.Discard, res.Body)
	return err
}
