package main

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
)

// 네트워크에서 클라이언트의 패킷을 복사하는 공격자 역할. 내용은 풀지 못하고 그대로 옮긴다.
type recorder struct {
	net.PacketConn
	mu      sync.Mutex
	packets [][]byte
}

func (r *recorder) WriteTo(p []byte, addr net.Addr) (int, error) {
	r.mu.Lock()
	r.packets = append(r.packets, append([]byte(nil), p...))
	r.mu.Unlock()
	return r.PacketConn.WriteTo(p, addr)
}

func replay(packets [][]byte, to net.Addr) error {
	conn, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		return err
	}
	defer conn.Close()
	for _, p := range packets {
		if _, err := conn.WriteTo(p, to); err != nil {
			return err
		}
	}
	time.Sleep(500 * time.Millisecond)
	return nil
}

type firstTry struct {
	status  int
	early   bool // 서버가 0-RTT를 받아들였는지
	packets [][]byte
	target  net.Addr
}

func sendEarly(cfg *tls.Config, path string) (*firstTry, error) {
	udp, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		return nil, err
	}
	defer udp.Close()
	tap := &recorder{PacketConn: udp}
	transport := &quic.Transport{Conn: tap}
	defer transport.Close()
	target, err := net.ResolveUDPAddr("udp4", serverHost+":443")
	if err != nil {
		return nil, err
	}
	c := openQUIC(cfg, quicConfig(), func(ctx context.Context, _ string, t *tls.Config, q *quic.Config) (*quic.Conn, error) {
		return transport.DialEarly(ctx, target, t, q)
	})
	defer c.close()
	status, _, err := c.do(http3.MethodGet0RTT, path)
	if err != nil {
		return nil, err
	}
	used, err := c.usedEarlyData()
	return &firstTry{status, used, tap.packets, target}, err
}

type tally struct{ executed, refused int }

func tallyOf(id string) (tally, error) {
	c := openH2()
	defer c.close()
	text, err := c.get("/count?id=" + id)
	if err != nil {
		return tally{}, err
	}
	var t tally
	_, err = fmt.Sscan(text, &t.executed, &t.refused)
	return t, err
}

func replayTo(path string) error {
	id := fmt.Sprintf("%s-%d", path[1:], time.Now().UnixNano())
	cfg := clientTLS()
	cfg.ClientSessionCache = tls.NewLRUClientSessionCache(8)
	if err := withTicket(openH3With, cfg); err != nil {
		return err
	}
	first, err := sendEarly(cfg, path+"?id="+id)
	if err != nil {
		return err
	}
	if !first.early {
		return fmt.Errorf("%s: 서버가 0-RTT를 받지 않음", path)
	}
	if first.status == http.StatusTooEarly {
		// 425를 받으면 핸드셰이크를 마친 연결로 다시 보낸다.
		c := openH3()
		defer c.close()
		if _, err := c.get(path + "?id=" + id); err != nil {
			return err
		}
	}
	time.Sleep(time.Second)
	before, err := tallyOf(id)
	if err != nil {
		return err
	}
	if err := replay(first.packets, first.target); err != nil {
		return err
	}
	after, err := tallyOf(id)
	if err != nil {
		return err
	}
	row(path, first.status, fmt.Sprintf("%d→%d", before.executed, after.executed), fmt.Sprintf("%d→%d", before.refused, after.refused))
	return nil
}

// 공격자는 응답을 풀 수 없다. 복사본에 425를 보냈는지는 서버가 센 횟수로 확인한다.
func runReplay() error {
	if err := joinAsClient(); err != nil {
		return err
	}
	if _, err := control("/net?oneway=20&loss=0"); err != nil {
		return err
	}
	fmt.Println("첫 연결의 UDP 데이터그램을 복사해 다시 보냄. 화살표는 보내기 전과 뒤")
	row("주소", "첫 응답", "실행 횟수", "425 횟수")
	for _, path := range []string{"/open", "/guarded"} {
		if err := replayTo(path); err != nil {
			return err
		}
	}
	return nil
}
