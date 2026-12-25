// HTTP/2와 HTTP/3를 같은 언어, 같은 처리 함수로 비교하는 실험.
package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"sort"
	"strings"
	"time"
)

var commands = map[string]func() error{
	"server":    runServer,
	"router":    runRouter,
	"oneloss":   runOneLoss,
	"many":      runMany,
	"handshake": runHandshake,
	"replay":    runReplay,
	"migrate":   runMigrate,
	"cpu":       runCPU,
	"hello":     runHello,
	"front":     runFront,
}

func main() {
	command, ok := commands[os.Args[1]]
	if !ok {
		log.Fatalf("모르는 명령: %s", os.Args[1])
	}
	if err := command(); err != nil {
		log.Fatal(err)
	}
}

// 셸을 거치지 않고 인자를 그대로 넘긴다.
func run(name string, args ...string) (string, error) {
	out, err := exec.Command(name, args...).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%s %v: %w: %s", name, args, err, out)
	}
	return string(out), nil
}

func runAll(commands ...[]string) error {
	for _, c := range commands {
		if _, err := run(c[0], c[1:]...); err != nil {
			return err
		}
	}
	return nil
}

// 묶음(GSO)으로 나가면 netem이 묶음째 버린다. 세그먼트를 하나씩 보내게 한다.
// QUIC 쪽은 QUIC_GO_DISABLE_GSO로 끈다.
func oneSegment(devices ...string) error {
	for _, dev := range devices {
		if _, err := run("ip", "link", "set", "dev", dev, "gso_max_segs", "1"); err != nil {
			return err
		}
	}
	return nil
}

func row(cells ...any) {
	texts := make([]string, len(cells))
	for i, c := range cells {
		texts[i] = fmt.Sprint(c)
	}
	fmt.Println(strings.Join(texts, "\t"))
}

func ms(d time.Duration) string { return fmt.Sprintf("%dms", d.Round(time.Millisecond).Milliseconds()) }

func sorted(values []time.Duration) []time.Duration {
	s := append([]time.Duration(nil), values...)
	sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
	return s
}

func median(values []time.Duration) time.Duration {
	s := sorted(values)
	mid := len(s) / 2
	if len(s)%2 == 1 {
		return s[mid]
	}
	return (s[mid-1] + s[mid]) / 2
}

func spread(values []time.Duration) string {
	s := sorted(values)
	return fmt.Sprintf("%d~%s", s[0].Milliseconds(), ms(s[len(s)-1]))
}
