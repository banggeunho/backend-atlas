package main

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"time"

	"github.com/quic-go/quic-go"
)

// 답하지 않는 상대에게 연결을 시도해, TLS 첫 레코드의 크기를 잰다.
func tcpHello(cfg *tls.Config) (int, error) {
	near, far := net.Pipe()
	defer near.Close()
	defer far.Close()
	go tls.Client(near, cfg).Handshake()
	if err := far.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		return 0, err
	}
	buf := make([]byte, 65535)
	return far.Read(buf)
}

// 답하지 않는 상대에게 연결을 시도해, 100ms 동안 온 UDP 데이터그램을 센다.
func quicHello(cfg *tls.Config) (datagrams, bytes int, err error) {
	sink, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		return 0, 0, err
	}
	defer sink.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go quic.DialAddr(ctx, sink.LocalAddr().String(), cfg, nil)
	buf := make([]byte, 65535)
	if err := sink.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		return 0, 0, err
	}
	for {
		n, _, err := sink.ReadFrom(buf)
		if err != nil {
			return datagrams, bytes, nil
		}
		datagrams++
		bytes += n
	}
}

func runHello() error {
	row("키 교환", "TLS 첫 레코드", "QUIC 데이터그램")
	groups := []struct {
		label  string
		curves []tls.CurveID
	}{
		{"X25519", []tls.CurveID{tls.X25519}},
		{"X25519MLKEM768 + X25519", []tls.CurveID{tls.X25519MLKEM768, tls.X25519}},
	}
	for _, g := range groups {
		cfg := &tls.Config{ServerName: "shop.test", CurvePreferences: g.curves, NextProtos: []string{"h3"}, MinVersion: tls.VersionTLS13}
		size, err := tcpHello(cfg)
		if err != nil {
			return err
		}
		datagrams, bytes, err := quicHello(cfg)
		if err != nil {
			return err
		}
		row(g.label, fmt.Sprintf("%d바이트", size), fmt.Sprintf("%d개, %d바이트", datagrams, bytes))
	}
	return nil
}
