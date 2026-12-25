package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
)

const streamWindow = 4 << 20

func newCertificate() (tls.Certificate, string, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "shop.test"},
		DNSNames:     []string{"shop.test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(7 * 24 * time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	hash := sha256.Sum256(spki)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, base64.StdEncoding.EncodeToString(hash[:]), nil
}

type counter struct {
	mu     sync.Mutex
	counts map[string]int
}

func (c *counter) add(id string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.counts[id]++
	return c.counts[id]
}

func (c *counter) get(id string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.counts[id]
}

// 같은 id의 요청이 n개 모이면 한꺼번에 답하게 한다.
type gates struct {
	mu    sync.Mutex
	waits map[string]*sync.WaitGroup
}

func (g *gates) wait(id string, n int) {
	g.mu.Lock()
	group, ok := g.waits[id]
	if !ok {
		group = &sync.WaitGroup{}
		group.Add(n)
		g.waits[id] = group
	}
	g.mu.Unlock()
	group.Done()
	group.Wait()
}

func number(r *http.Request, name string) int {
	n, _ := strconv.Atoi(r.URL.Query().Get(name))
	return n
}

func writeBody(w http.ResponseWriter, size int) {
	w.Header().Set("Content-Length", strconv.Itoa(size))
	chunk := make([]byte, 32<<10)
	for size > 0 {
		n, err := w.Write(chunk[:min(size, len(chunk))])
		if err != nil {
			return
		}
		size -= n
	}
}

type connKey struct{}

var connSerial atomic.Int32

// 연결마다 번호를 붙여, 같은 연결로 온 요청인지 응답에서 알 수 있게 한다.
func withSerial(ctx context.Context) context.Context {
	return context.WithValue(ctx, connKey{}, connSerial.Add(1))
}
func numberTCP(ctx context.Context, _ net.Conn) context.Context    { return withSerial(ctx) }
func numberQUIC(ctx context.Context, _ *quic.Conn) context.Context { return withSerial(ctx) }

func isEarly(r *http.Request) bool { return r.TLS != nil && !r.TLS.HandshakeComplete }

func newHandler() http.Handler {
	orders := &counter{counts: map[string]int{}}
	refused := &counter{counts: map[string]int{}}
	gate := &gates{waits: map[string]*sync.WaitGroup{}}
	mux := http.NewServeMux()
	mux.HandleFunc("/body", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(time.Duration(number(r, "wait")) * time.Millisecond)
		writeBody(w, number(r, "size"))
	})
	mux.HandleFunc("/early", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, isEarly(r)) })
	mux.HandleFunc("/gate", func(w http.ResponseWriter, r *http.Request) {
		gate.wait(r.URL.Query().Get("id"), number(r, "n"))
		writeBody(w, number(r, "size"))
	})
	mux.HandleFunc("/open", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, orders.add(r.URL.Query().Get("id")))
	})
	mux.HandleFunc("/guarded", func(w http.ResponseWriter, r *http.Request) {
		if isEarly(r) {
			refused.add(r.URL.Query().Get("id"))
			w.WriteHeader(http.StatusTooEarly)
			return
		}
		fmt.Fprint(w, orders.add(r.URL.Query().Get("id")))
	})
	mux.HandleFunc("/count", func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Query().Get("id")
		fmt.Fprintf(w, "%d %d", orders.get(id), refused.get(id))
	})
	mux.HandleFunc("/hello", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "연결 #%d", r.Context().Value(connKey{}))
	})
	mux.HandleFunc("/{$}", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "<!doctype html><title>shop</title>")
	})
	return mux
}

func advertise(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Alt-Svc", `h3=":443"; ma=86400`)
		next.ServeHTTP(w, r)
	})
}

func processCPU() time.Duration {
	var usage syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &usage); err != nil {
		return 0
	}
	return time.Duration(usage.Utime.Nano() + usage.Stime.Nano())
}

// UDP로 보내기를 호출한 횟수. GSO를 쓰면 한 번에 패킷 여러 개가 나간다.
func udpSends() (int, error) {
	text, err := os.ReadFile("/proc/net/snmp")
	if err != nil {
		return 0, err
	}
	rows := [][]string{}
	for line := range strings.Lines(string(text)) {
		if strings.HasPrefix(line, "Udp:") {
			rows = append(rows, strings.Fields(line))
		}
	}
	if len(rows) != 2 {
		return 0, errors.New("UDP 통계가 없음")
	}
	return strconv.Atoi(rows[1][slices.Index(rows[0], "OutDatagrams")])
}

func runServer() error {
	if os.Getenv("ONE_SEGMENT") != "" {
		if err := oneSegment("eth0"); err != nil {
			return err
		}
	}
	cert, spki, err := newCertificate()
	if err != nil {
		return err
	}
	handler := advertise(newHandler())
	errs := make(chan error)
	tcp := &http.Server{Addr: ":443", Handler: handler, ConnContext: numberTCP, TLSConfig: &tls.Config{Certificates: []tls.Certificate{cert}}}
	go func() { errs <- tcp.ListenAndServeTLS("", "") }()

	packets := &tracers{}
	quicServer := &http3.Server{
		Addr: ":443", Handler: handler, ConnContext: numberQUIC,
		TLSConfig:  http3.ConfigureTLSConfig(&tls.Config{Certificates: []tls.Certificate{cert}}),
		QUICConfig: &quic.Config{Allow0RTT: true, Tracer: packets.trace},
	}
	go func() { errs <- quicServer.ListenAndServe() }()
	go func() { errs <- serveMigration(cert) }()

	control := http.NewServeMux()
	control.HandleFunc("/ready", func(w http.ResponseWriter, _ *http.Request) {
		conn, err := net.DialTimeout("tcp", "127.0.0.1:443", time.Second)
		if err != nil {
			http.Error(w, err.Error(), http.StatusServiceUnavailable)
			return
		}
		conn.Close()
	})
	control.HandleFunc("/spki", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, spki) })
	control.HandleFunc("/cpu", func(w http.ResponseWriter, _ *http.Request) {
		sends, err := udpSends()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		fmt.Fprint(w, processCPU().Nanoseconds(), " ", sends)
	})
	control.HandleFunc("/trace", func(_ http.ResponseWriter, r *http.Request) { packets.enable(r.URL.Query().Get("on") == "1") })
	control.HandleFunc("/sent", func(w http.ResponseWriter, r *http.Request) {
		log := packets.find(r.URL.Query().Get("conn"))
		if log == nil {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, log.sentText())
	})
	control.HandleFunc("/routes", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, routes.take()) })
	go func() { errs <- http.ListenAndServe(":8080", control) }()
	return <-errs
}
