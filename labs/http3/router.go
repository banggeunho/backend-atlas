package main

import (
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
)

type router struct{ near, far string }

func holds(dev net.Interface, address string) bool {
	addrs, err := dev.Addrs()
	if err != nil {
		return false
	}
	for _, a := range addrs {
		if ip, _, err := net.ParseCIDR(a.String()); err == nil && ip.String() == address {
			return true
		}
	}
	return false
}

func deviceOf(address string) (string, error) {
	devices, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	for _, dev := range devices {
		if holds(dev, address) {
			return dev.Name, nil
		}
	}
	return "", fmt.Errorf("%s 주소를 가진 장치가 없음", address)
}

// 쿼리 값은 범위 안의 정수만 받는다.
func bounded(q url.Values, name string, low, high int) (string, error) {
	n, err := strconv.Atoi(q.Get(name))
	if err != nil || n < low || n > high {
		return "", fmt.Errorf("%s: %d~%d의 정수가 아님", name, low, high)
	}
	return strconv.Itoa(n), nil
}

// 라우터가 직접 보내는 제어 응답은 1번 줄로 빼서 지연과 손실을 걸지 않고, 패킷 수에도 넣지 않는다.
func (r router) prepare() error {
	return runAll(
		strings.Fields("tc qdisc replace dev "+r.near+" root handle 1: prio bands 2 priomap 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1"),
		strings.Fields("tc filter replace dev "+r.near+" parent 1: protocol ip prio 1 u32 match ip src "+os.Getenv("NEAR")+"/32 flowid 1:1"),
	)
}

// 왕복 지연은 양방향에 절반씩, 손실은 서버가 보내는 방향에만 건다.
func (r router) shape(q url.Values) (string, error) {
	oneway, err := bounded(q, "oneway", 0, 1000)
	if err != nil {
		return "", err
	}
	loss, err := bounded(q, "loss", 0, 100)
	if err != nil {
		return "", err
	}
	delay := []string{"netem", "limit", "100000", "delay", oneway + "ms"}
	toServer := append([]string{"tc", "qdisc", "replace", "dev", r.far, "root"}, delay...)
	toClient := append([]string{"tc", "qdisc", "replace", "dev", r.near, "parent", "1:2", "handle", "20:"}, delay...)
	if loss != "0" {
		toClient = append(toClient, "loss", loss+"%")
	}
	return "", runAll(toServer, toClient)
}

var netemCount = regexp.MustCompile(`(?s)qdisc netem 20:.*?(\d+) pkt \(dropped (\d+)`)

func (r router) packets(url.Values) (string, error) {
	out, err := run("tc", "-s", "qdisc", "show", "dev", r.near)
	if err != nil {
		return "", err
	}
	m := netemCount.FindStringSubmatch(out)
	if m == nil {
		return "", fmt.Errorf("netem 통계가 없음: %s", out)
	}
	return m[1] + " " + m[2], nil
}

// 서버가 보낸 패킷 가운데 IP 길이가 범위에 드는 첫 패킷만 버린다. 재전송은 통과한다.
func (r router) dropOnce(q url.Values) (string, error) {
	low, err := bounded(q, "min", 1, 65535)
	if err != nil {
		return "", err
	}
	high, err := bounded(q, "max", 1, 65535)
	if err != nil {
		return "", err
	}
	return "", runAll(
		[]string{"iptables", "-F", "FORWARD"},
		[]string{"iptables", "-A", "FORWARD", "-i", r.far, "-m", "length", "--length", low + ":" + high,
			"-m", "limit", "--limit", "1/hour", "--limit-burst", "1", "-j", "DROP"},
	)
}

func (r router) dropped(url.Values) (string, error) {
	out, err := run("iptables", "-L", "FORWARD", "-v", "-x", "-n")
	if err != nil {
		return "", err
	}
	lines := strings.Split(out, "\n")
	if len(lines) < 3 || lines[2] == "" {
		return "", fmt.Errorf("버리는 규칙이 없음")
	}
	return strings.Fields(lines[2])[0], nil
}

var udpTargets = map[string]string{"open": "ACCEPT", "drop": "DROP", "reject": "REJECT"}

func (r router) udp(q url.Values) (string, error) {
	target, ok := udpTargets[q.Get("mode")]
	if !ok {
		return "", fmt.Errorf("mode: open, drop, reject 가운데 하나가 아님")
	}
	return "", runAll(
		[]string{"iptables", "-F", "FORWARD"},
		[]string{"iptables", "-A", "FORWARD", "-p", "udp", "--dport", "443", "-j", target},
	)
}

func runRouter() error {
	near, err := deviceOf(os.Getenv("NEAR"))
	if err != nil {
		return err
	}
	far, err := deviceOf(os.Getenv("FAR"))
	if err != nil {
		return err
	}
	if err := oneSegment(near, far); err != nil {
		return err
	}
	r := router{near, far}
	if err := r.prepare(); err != nil {
		return err
	}
	actions := map[string]func(url.Values) (string, error){
		"/net": r.shape, "/packets": r.packets, "/drop-once": r.dropOnce, "/dropped": r.dropped, "/udp": r.udp,
		"/ready": func(url.Values) (string, error) { return "ok", nil },
	}
	for path, action := range actions {
		http.HandleFunc(path, func(w http.ResponseWriter, req *http.Request) {
			out, err := action(req.URL.Query())
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			fmt.Fprint(w, out)
		})
	}
	return http.ListenAndServe(":8080", nil)
}
