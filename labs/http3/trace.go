package main

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"

	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/qlog"
	"github.com/quic-go/quic-go/qlogwriter"
)

// qlog 이벤트에서 1-RTT 패킷의 번호와 그 안에 담긴 요청 스트림만 남긴다.
type packetLog struct {
	mu       sync.Mutex
	sent     map[int64][]int64
	received map[int64]bool
}

func newPacketLog() *packetLog {
	return &packetLog{sent: map[int64][]int64{}, received: map[int64]bool{}}
}

func (l *packetLog) AddProducer() qlogwriter.Recorder { return l }
func (l *packetLog) Close() error                     { return nil }

func (l *packetLog) RecordEvent(e qlogwriter.Event) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if p, ok := e.(qlog.PacketReceived); ok && p.Header.PacketType == qlog.PacketType1RTT {
		l.received[int64(p.Header.PacketNumber)] = true
	}
	if p, ok := e.(qlog.PacketSent); ok && p.Header.PacketType == qlog.PacketType1RTT {
		l.sent[int64(p.Header.PacketNumber)] = requestStreams(p.Frames)
	}
}

// 클라이언트가 연 양방향 스트림의 번호는 4의 배수다. HTTP/3는 요청마다 하나씩 쓴다.
func requestStreams(frames []qlog.Frame) []int64 {
	seen := map[int64]bool{}
	for _, f := range frames {
		if s, ok := f.Frame.(*qlog.StreamFrame); ok && s.StreamID%4 == 0 {
			seen[int64(s.StreamID)] = true
		}
	}
	ids := []int64{}
	for id := range seen {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	return ids
}

func (l *packetLog) sentText() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	lines := []string{}
	for number, streams := range l.sent {
		lines = append(lines, fmt.Sprintf("%d %d", number, len(streams)))
	}
	return strings.Join(lines, "\n")
}

func (l *packetLog) got(number int64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.received[number]
}

// 연결마다 기록을 하나씩 만든다. 켜지 않으면 기록하지 않는다.
type tracers struct {
	mu   sync.Mutex
	on   bool
	logs map[string]*packetLog
}

func (t *tracers) trace(_ context.Context, _ bool, id quic.ConnectionID) qlogwriter.Trace {
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.on {
		return nil
	}
	log := newPacketLog()
	t.logs[id.String()] = log
	return log
}

func (t *tracers) enable(on bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.on = on
	t.logs = map[string]*packetLog{}
}

func (t *tracers) find(id string) *packetLog {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.logs[id]
}
