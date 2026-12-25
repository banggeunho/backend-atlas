package main

import (
	"fmt"
	"time"
)

const (
	cpuBytes = 500_000_000
	cpuRuns  = 5
)

type usage struct {
	cpu   time.Duration
	sends int // UDP로 보내기를 호출한 횟수
}

func serverUsage() (usage, error) {
	text, err := fetch("http://" + serverHost + ":8080/cpu")
	if err != nil {
		return usage{}, err
	}
	var u usage
	var nanos int64
	_, err = fmt.Sscan(text, &nanos, &u.sends)
	u.cpu = time.Duration(nanos)
	return u, err
}

func transferCost(open func() *client) (spent usage, took time.Duration, err error) {
	c := open()
	defer c.close()
	if _, err := c.get("/body?size=20000000"); err != nil {
		return usage{}, 0, err
	}
	before, err := serverUsage()
	if err != nil {
		return usage{}, 0, err
	}
	start := time.Now()
	if err := c.discard(fmt.Sprintf("/body?size=%d", cpuBytes)); err != nil {
		return usage{}, 0, err
	}
	took = time.Since(start)
	after, err := serverUsage()
	return usage{after.cpu - before.cpu, after.sends - before.sends}, took, err
}

// 패킷 하나(약 1,400바이트)보다 크면 GSO로 묶어 보낸 것이다. TCP는 UDP를 쓰지 않아 비운다.
func perSend(sends int) string {
	if sends < 1000 {
		return "-"
	}
	return fmt.Sprintf("%d바이트", cpuBytes*cpuRuns/sends)
}

// 지연과 손실 없이 큰 본문을 보내고, 서버 프로세스가 쓴 CPU 시간을 잰다.
func runCPU() error {
	row("프로토콜", "서버 CPU(1GB당)", "범위", "전송 속도", "보내기 1회당")
	for _, open := range []func() *client{openH2, openH3} {
		var cpus, tooks []time.Duration
		sends := 0
		for range cpuRuns {
			spent, took, err := transferCost(open)
			if err != nil {
				return err
			}
			sends += spent.sends
			cpus = append(cpus, spent.cpu*(1_000_000_000/cpuBytes))
			tooks = append(tooks, took)
		}
		gbps := float64(cpuBytes*8) / median(tooks).Seconds() / 1e9
		row(open().name, ms(median(cpus)), spread(cpus), fmt.Sprintf("%.1fGbps", gbps), perSend(sends))
	}
	return nil
}
