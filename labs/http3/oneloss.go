package main

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/quic-go/quic-go"
)

const (
	oneLossRounds = 10
	responses     = 6
	lostResponse  = 2
)

// 2번만 본문을 크게 해 패킷 길이로 구별한다.
func spacedPaths() []string {
	paths := make([]string, responses)
	for i := range paths {
		size := 900
		if i+1 == lostResponse {
			size = 1150
		}
		paths[i] = fmt.Sprintf("/body?size=%d&wait=%d", size, (i+1)*10)
	}
	return paths
}

func gatedPaths(id string) []string {
	paths := make([]string, responses)
	for i := range paths {
		paths[i] = fmt.Sprintf("/gate?id=%s&n=%d&size=100", id, responses)
	}
	return paths
}

type lossResult struct {
	times   [responses][]time.Duration
	dropped int
	late    []int
}

func (r *lossResult) add(times []time.Duration) {
	late := 0
	for i, t := range times {
		r.times[i] = append(r.times[i], t)
		// 손실이 없을 때의 완료 시각보다 RTT의 절반 넘게 늦으면 늦은 응답으로 센다.
		if t > 60*time.Millisecond {
			late++
		}
	}
	r.late = append(r.late, late)
}

func measureLoss(open func() *client, minLen, maxLen int, paths func(id string) []string) (*lossResult, error) {
	result := &lossResult{}
	for i := range oneLossRounds {
		c := open()
		id := fmt.Sprintf("%d-%d", time.Now().UnixNano(), i)
		if _, err := c.together(paths(id + "-warm")); err != nil {
			return nil, err
		}
		if maxLen > 0 {
			if _, err := control("/drop-once?min=%d&max=%d", minLen, maxLen); err != nil {
				return nil, err
			}
		}
		times, err := c.together(paths(id))
		if err != nil {
			return nil, err
		}
		result.add(times)
		if maxLen > 0 {
			n, err := controlNumber("/dropped")
			if err != nil {
				return nil, err
			}
			result.dropped += n
		}
		if _, err := control("/udp?mode=open"); err != nil {
			return nil, err
		}
		if c.inspect != nil {
			if err := c.inspect(); err != nil {
				return nil, err
			}
		}
		c.close()
	}
	return result, nil
}

func runOneLoss() error {
	if err := joinAsClient(); err != nil {
		return err
	}
	if _, err := control("/net?oneway=20&loss=0"); err != nil {
		return err
	}
	spaced := func(string) []string { return spacedPaths() }
	cases := []struct {
		open func() *client
		max  int
	}{{openH2, 0}, {openH2, 1290}, {openH3, 0}, {openH3, 1290}}
	results := make([]*lossResult, len(cases))
	for i, c := range cases {
		r, err := measureLoss(c.open, 1170, c.max, spaced)
		if err != nil {
			return err
		}
		results[i] = r
	}
	row("응답", "H2 정상", "H2 손실", "H3 정상", "H3 손실")
	for i := range responses {
		cells := []any{fmt.Sprintf("%d번", i+1)}
		for _, r := range results {
			cells = append(cells, ms(median(r.times[i])))
		}
		row(cells...)
	}
	fmt.Printf("\n버린 패킷(%d회 합계): %d, %d, %d, %d\n", oneLossRounds,
		results[0].dropped, results[1].dropped, results[2].dropped, results[3].dropped)
	return runPacked()
}

// 서버가 보냈지만 클라이언트가 받지 못한 패킷에 응답이 몇 개 담겼는지 qlog로 센다.
func streamsInLost(mine *tracers) (int, error) {
	for id, log := range mine.logs {
		text, err := fetch("http://" + serverHost + ":8080/sent?conn=" + id)
		if err != nil {
			return 0, err
		}
		return lostStreams(text, log)
	}
	return 0, errors.New("기록한 연결이 없음")
}

func lostStreams(sent string, log *packetLog) (int, error) {
	total := 0
	for line := range strings.Lines(sent) {
		var number int64
		var streams int
		if _, err := fmt.Sscan(line, &number, &streams); err != nil {
			return 0, err
		}
		if !log.got(number) {
			total += streams
		}
	}
	return total, nil
}

// 작은 응답 여섯 개를 동시에 보내고, 응답이 여럿 담길 만큼 큰 첫 패킷 하나를 버린다.
func runPacked() error {
	if _, err := fetch("http://" + serverHost + ":8080/trace?on=1"); err != nil {
		return err
	}
	var packed []int
	open := func() *client {
		mine := &tracers{on: true, logs: map[string]*packetLog{}}
		config := quicConfig()
		config.Tracer = mine.trace
		c := openQUIC(clientTLS(), config, quic.DialAddrEarly)
		c.inspect = func() error {
			n, err := streamsInLost(mine)
			packed = append(packed, n)
			return err
		}
		return c
	}
	fmt.Printf("\nHTTP/3로 작은 응답 %d개를 동시에 보냄, %d회\n", responses, oneLossRounds)
	row("큰 패킷 하나", "늦은 응답 수", "패킷에 든 응답 수")
	for _, test := range []struct {
		label string
		max   int
	}{{"그대로 둠", 0}, {"버림", 1290}} {
		packed = nil
		r, err := measureLoss(open, 350, test.max, gatedPaths)
		if err != nil {
			return err
		}
		row(test.label, list(r.late), list(packed))
		if test.max > 0 {
			fmt.Printf("\n버린 패킷: %d개\n", r.dropped)
		}
	}
	_, err := fetch("http://" + serverHost + ":8080/trace?on=0")
	return err
}

func list(values []int) string { return strings.Trim(fmt.Sprint(values), "[]") }
