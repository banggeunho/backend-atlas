package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
)

const (
	idLength    = 8
	backendPort = 4440
	byAddress   = 4451
	byID        = 4452
	afterMove   = 3 * time.Second
)

// connection ID의 맨 앞 1바이트에 서버 번호를 적는다. 실험용 형식이라 AWS NLB 등 실제 제품의 형식과는 다르다.
type numbered struct{ server byte }

func (n numbered) ConnectionIDLen() int { return idLength }
func (n numbered) GenerateConnectionID() (quic.ConnectionID, error) {
	id := make([]byte, idLength)
	if _, err := rand.Read(id); err != nil {
		return quic.ConnectionID{}, err
	}
	id[0] = n.server
	return quic.ConnectionIDFromBytes(id), nil
}

func serveBackend(cert tls.Certificate, server byte) error {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{Port: backendPort + int(server)})
	if err != nil {
		return err
	}
	transport := &quic.Transport{Conn: conn, ConnectionIDGenerator: numbered{server}}
	listener, err := transport.ListenEarly(http3.ConfigureTLSConfig(&tls.Config{Certificates: []tls.Certificate{cert}}), &quic.Config{})
	if err != nil {
		return err
	}
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "서버 %d 연결 #%d", server, r.Context().Value(connKey{}))
	})
	return (&http3.Server{Handler: handler, ConnContext: numberQUIC}).ServeListener(listener)
}

type picker func(packet []byte, known int) (backend int)

type balancer struct {
	front *net.UDPConn
	mu    sync.Mutex
	next  int
	first map[string]int
	links map[string]*net.UDPConn
	pick  picker
}

// 처음 보는 주소는 다음 서버에 배정한다.
func (b *balancer) assigned(addr string) int {
	if _, ok := b.first[addr]; !ok {
		b.next = b.next%2 + 1
		b.first[addr] = b.next
	}
	return b.first[addr]
}

func (b *balancer) link(client *net.UDPAddr, backend int) (*net.UDPConn, error) {
	key := fmt.Sprint(client, backend)
	if conn, ok := b.links[key]; ok {
		return conn, nil
	}
	conn, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: backendPort + backend})
	if err != nil {
		return nil, err
	}
	b.links[key] = conn
	go b.reply(conn, client)
	return conn, nil
}

func (b *balancer) reply(conn *net.UDPConn, client *net.UDPAddr) {
	buf := make([]byte, 65535)
	for {
		n, err := conn.Read(buf)
		if err != nil {
			return
		}
		if _, err := b.front.WriteToUDP(buf[:n], client); err != nil {
			log.Print(err)
		}
	}
}

func (b *balancer) run() error {
	buf := make([]byte, 65535)
	for {
		n, client, err := b.front.ReadFromUDP(buf)
		if err != nil {
			return err
		}
		packet := buf[:n]
		backend := b.pick(packet, b.assigned(client.String()))
		routes.add(client, packet, backend)
		conn, err := b.link(client, backend)
		if err != nil {
			return err
		}
		if _, err := conn.Write(packet); err != nil {
			log.Print(err)
		}
	}
}

func isShort(packet []byte) bool { return packet[0]&0x80 == 0 && len(packet) > idLength }

// 로드 밸런서가 본 주소, connection ID, 고른 서버를 바뀔 때마다 적는다.
type routeLog struct {
	mu    sync.Mutex
	lines []string
}

var routes = &routeLog{}

func (l *routeLog) add(client *net.UDPAddr, packet []byte, backend int) {
	if !isShort(packet) {
		return
	}
	line := fmt.Sprintf("%s %x %d", client.IP, packet[1:1+idLength], backend)
	l.mu.Lock()
	defer l.mu.Unlock()
	if !slices.Contains(l.lines, line) {
		l.lines = append(l.lines, line)
	}
}

func (l *routeLog) take() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	text := strings.Join(l.lines, "\n")
	l.lines = nil
	return text
}

func pickByAddress(_ []byte, known int) int { return known }

// 핸드셰이크 뒤의 짧은 헤더 패킷은 첫 비트가 0이고, 두 번째 바이트부터 connection ID다.
func pickByID(packet []byte, known int) int {
	if !isShort(packet) {
		return known
	}
	if server := int(packet[1]); server == 1 || server == 2 {
		return server
	}
	return known
}

func serveBalancer(port int, pick picker) error {
	front, err := net.ListenUDP("udp4", &net.UDPAddr{Port: port})
	if err != nil {
		return err
	}
	b := &balancer{front: front, first: map[string]int{}, links: map[string]*net.UDPConn{}, pick: pick}
	return b.run()
}

func serveMigration(cert tls.Certificate) error {
	errs := make(chan error)
	go func() { errs <- serveBackend(cert, 1) }()
	go func() { errs <- serveBackend(cert, 2) }()
	go func() { errs <- serveBalancer(byAddress, pickByAddress) }()
	go func() { errs <- serveBalancer(byID, pickByID) }()
	return <-errs
}

// 옛 주소를 지우고 새 주소만 남긴다. 휴대폰이 Wi-Fi에서 이동 통신으로 바꾼 상황에 해당한다.
func useAddress(address string) error {
	far := os.Getenv("FAR")
	return runAll(
		[]string{"ip", "addr", "flush", "dev", "eth0"},
		[]string{"ip", "addr", "add", address + "/32", "dev", "eth0"},
		[]string{"ip", "route", "replace", routerHost + "/32", "dev", "eth0"},
		[]string{"ip", "route", "replace", far, "via", routerHost, "src", address},
	)
}

func ask(rt http.RoundTripper, url string, limit time.Duration) (string, time.Duration, error) {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", 0, err
	}
	start := time.Now()
	res, err := rt.RoundTrip(req)
	if err != nil {
		return "", time.Since(start), err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	return string(body), time.Since(start), err
}

func reason(err error) string {
	var idle *quic.IdleTimeoutError
	var reset *quic.StatelessResetError
	var socket *net.OpError
	switch {
	case errors.As(err, &idle):
		return "연결의 유휴 시간 초과"
	case errors.As(err, &reset):
		return "stateless reset"
	case errors.Is(err, context.DeadlineExceeded):
		return "시간 초과"
	case errors.As(err, &socket):
		return "소켓 오류: " + socket.Err.Error()
	}
	return "기타: " + err.Error()
}

// 새 주소의 소켓도 자기 패킷을 알아보려면 클라이언트 쪽 connection ID가 비어 있지 않아야 한다.
// quic.DialAddrEarly는 빈 ID를 쓰므로 Transport를 직접 만든다.
func openMovable() *client {
	return openQUIC(clientTLS(), quicConfig(), func(ctx context.Context, addr string, t *tls.Config, q *quic.Config) (*quic.Conn, error) {
		target, err := net.ResolveUDPAddr("udp4", addr)
		if err != nil {
			return nil, err
		}
		udp, err := net.ListenUDP("udp4", nil)
		if err != nil {
			return nil, err
		}
		return (&quic.Transport{Conn: udp}).DialEarly(ctx, target, t, q)
	})
}

// 클라이언트가 직접 옮긴다. 새 주소에서 경로를 검증한 뒤 바꾼다.
func moveActively(c *client, second string) error {
	if err := runAll([]string{"ip", "addr", "add", second + "/32", "dev", "eth0"}); err != nil {
		return err
	}
	udp, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP(second)})
	if err != nil {
		return err
	}
	path, err := c.quic.Load().AddPath(&quic.Transport{Conn: udp})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), afterMove)
	defer cancel()
	if err := path.Probe(ctx); err != nil {
		return fmt.Errorf("경로 검증: %w", err)
	}
	return path.Switch()
}

// 클라이언트의 QUIC은 주소가 바뀐 것을 모른다. NAT가 주소만 바꾼 경우와 같다.
func movePassively(*client, string) error { return nil }

type migration struct {
	label, url string
	open       func() *client
	move       func(*client, string) error
}

func lastRoute(text, address string) (id, server string) {
	for line := range strings.Lines(text) {
		f := strings.Fields(line)
		if len(f) == 3 && f[0] == address {
			id, server = f[1], f[2]
		}
	}
	return id, server
}

func describeRoute(text, first, second string) (id, server string) {
	before, _ := lastRoute(text, first)
	after, server := lastRoute(text, second)
	if after == "" {
		return "-", "-"
	}
	if before == after {
		return "그대로", server
	}
	return "새 ID", server
}

func (m migration) try(first, second string) error {
	if err := useAddress(first); err != nil {
		return err
	}
	if _, err := fetch("http://" + serverHost + ":8080/routes"); err != nil {
		return err
	}
	c := m.open()
	before, _, err := ask(c.rt, m.url, requestLimit)
	if err != nil {
		return err
	}
	// 핸드셰이크 뒤에 오는 connection ID 교환을 기다린다.
	time.Sleep(300 * time.Millisecond)
	result := m.after(c, second)
	if result == "" {
		if err := useAddress(second); err != nil {
			return err
		}
		body, took, err := ask(c.rt, m.url, afterMove)
		result = m.verdict(before, body, took, err)
	}
	text, err := fetch("http://" + serverHost + ":8080/routes")
	if err != nil {
		return err
	}
	id, server := describeRoute(text, first, second)
	row(m.label, result, c.dials.Load(), id, server)
	return nil
}

// 옮기기에 실패하면 이유를, 성공하면 빈 글자를 돌려준다.
func (m migration) after(c *client, second string) string {
	if err := m.move(c, second); err != nil {
		return "경로 검증 " + reason(err)
	}
	return ""
}

func (m migration) verdict(before, body string, took time.Duration, err error) string {
	if err != nil {
		return reason(err)
	}
	if body != before {
		return "새 연결 " + ms(took)
	}
	return "같은 연결 " + ms(took)
}

func runMigrate() error {
	if err := joinAsClient(); err != nil {
		return err
	}
	if _, err := control("/net?oneway=20&loss=0"); err != nil {
		return err
	}
	first, second := os.Getenv("FIRST"), os.Getenv("SECOND")
	single := "https://" + serverHost + "/hello"
	address := fmt.Sprintf("https://%s:%d/", serverHost, byAddress)
	id := fmt.Sprintf("https://%s:%d/", serverHost, byID)
	fmt.Println("주소가 바뀐 뒤 같은 연결로 다음 요청")
	row("구성", "결과", "맺은 연결", "보낸 ID", "고른 서버")
	for _, m := range []migration{
		{"H2, 서버 1대", single, openH2, movePassively},
		{"H3, 서버 1대", single, openH3, movePassively},
		{"주소로 나눔, 주소만 바뀜", address, openH3, movePassively},
		{"ID로 나눔, 주소만 바뀜", id, openH3, movePassively},
		{"주소로 나눔, 직접 이동", address, openMovable, moveActively},
		{"ID로 나눔, 직접 이동", id, openMovable, moveActively},
	} {
		if err := m.try(first, second); err != nil {
			return fmt.Errorf("%s: %w", m.label, err)
		}
	}
	return nil
}
