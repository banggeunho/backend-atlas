package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const manyRequests = 24

func envNumber(name string, fallback int) int {
	n, err := strconv.Atoi(os.Getenv(name))
	if err != nil {
		return fallback
	}
	return n
}

func same(path string, n int) []string {
	paths := make([]string, n)
	for i := range paths {
		paths[i] = path
	}
	return paths
}

func packetCounts() (total, dropped float64, err error) {
	text, err := control("/packets")
	if err != nil {
		return 0, 0, err
	}
	_, err = fmt.Sscan(text, &total, &dropped)
	return total, dropped, err
}

type manyResult struct {
	halves, totals []time.Duration // 응답의 절반이 끝난 때와 모두 끝난 때
	sent, dropped  float64
	failed         int
}

// 24개면 12번째 응답이 끝난 때다.
func halfDone(times []time.Duration) time.Duration { return sorted(times)[(len(times)+1)/2-1] }

// 예열이 끝난 뒤부터 마지막 응답까지의 패킷만 센다.
func (r *manyResult) measure(c *client, paths []string) error {
	sent0, dropped0, err := packetCounts()
	if err != nil {
		return err
	}
	times, failure := c.together(paths)
	sent1, dropped1, err := packetCounts()
	if err != nil {
		return err
	}
	r.sent += sent1 - sent0
	r.dropped += dropped1 - dropped0
	if failure != nil {
		r.failed++
		return nil
	}
	r.halves = append(r.halves, halfDone(times))
	r.totals = append(r.totals, sorted(times)[len(times)-1])
	return nil
}

func (r *manyResult) lossRate() string {
	return fmt.Sprintf("%.1f%%", 100*r.dropped/max(1, r.sent+r.dropped))
}

func measureMany(open func() *client, size, requests, runs int) (*manyResult, error) {
	result := &manyResult{}
	path := fmt.Sprintf("/body?size=%d", size)
	for range runs {
		c := open()
		// 혼잡 창을 키운 뒤 잰다. 연결 초반에는 창을 세는 단위(TCP는 패킷, QUIC은 바이트)가 달라 결과가 섞인다.
		if _, err := c.get("/body?size=500000"); err != nil {
			return nil, err
		}
		if err := result.measure(c, same(path, requests)); err != nil {
			return nil, err
		}
		c.close()
	}
	return result, nil
}

type load struct {
	label                string
	size, requests, runs int
}

func (l load) print(open func() *client) (int, error) {
	r, err := measureMany(open, l.size, l.requests, l.runs)
	if err != nil {
		return 0, err
	}
	if len(r.totals) == 0 {
		return r.failed, fmt.Errorf("%s: 끝난 회차가 없음", l.label)
	}
	half := "-"
	if l.requests > 1 {
		half = fmt.Sprint(median(r.halves).Milliseconds())
	}
	row(l.label+" "+open().name, half, median(r.totals).Milliseconds(), strings.TrimSuffix(spread(r.totals), "ms"), r.lossRate())
	return r.failed, nil
}

func runMany() error {
	if err := joinAsClient(); err != nil {
		return err
	}
	runs := envNumber("RUNS", 9)
	// 2MB×1은 스트림이 하나라 다중화의 이득이 없다. 두 구현의 차이를 가늠하는 기준으로 쓴다.
	loads := []load{
		{"2KB×24", 2000, manyRequests, runs},
		{"20KB×24", 20000, manyRequests, runs},
		{"2MB×1", 2000000, 1, (runs + 1) / 2},
	}
	failures := 0
	fmt.Printf("RTT 40ms, 조건마다 %d번(2MB는 %d번), 시간은 ms\n", runs, (runs+1)/2)
	for _, loss := range []int{0, 2} {
		if _, err := control("/net?oneway=20&loss=%d", loss); err != nil {
			return err
		}
		fmt.Printf("\n라우터에 넣은 손실 %d%%\n", loss)
		row("조건", "절반", "모두", "범위", "손실")
		for _, l := range loads {
			for _, open := range []func() *client{openH2, openH3} {
				failed, err := l.print(open)
				if err != nil {
					return err
				}
				failures += failed
			}
		}
	}
	fmt.Printf("\n실패한 회차: %d개\n", failures)
	return nil
}
