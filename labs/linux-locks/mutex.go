// 실습용 뮤텍스 대신 Go의 sync.Mutex를 써도 같은 경향인지 본다.
package main

import (
	"encoding/json"
	"fmt"
	"sync"
	"time"
)

type view struct {
	Product int    `json:"product"`
	Path    string `json:"path"`
}

var line = []byte(`{"product":7,"path":"/products/7","member":100000,"device":"app","at":1790000000000}`)

func parse() int {
	var v view
	if err := json.Unmarshal(line, &v); err != nil {
		panic(err)
	}
	return v.Product
}

type counter struct {
	mu     sync.Mutex
	counts [1000]int
}

func (c *counter) whole() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.counts[parse()]++
}

func (c *counter) short() {
	product := parse()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.counts[product]++
}

func perSecond(record func(), workers int) int {
	var group sync.WaitGroup
	done := make([]int, workers)
	start := make(chan struct{})
	var deadline time.Time
	for id := range workers {
		group.Go(func() {
			<-start
			n := 0
			for ; n%100 != 0 || time.Now().Before(deadline); n++ {
				record()
			}
			done[id] = n
		})
	}
	// 고루틴을 모두 만든 뒤 함께 시작해야 처리한 수와 시간의 시작이 같다.
	started := time.Now()
	deadline = started.Add(1500 * time.Millisecond)
	close(start)
	group.Wait()
	total := 0
	for _, n := range done {
		total += n
	}
	return int(float64(total) / time.Since(started).Seconds())
}

func main() {
	var c counter
	fmt.Println("방법\t고루틴 1개\t4개\t8개")
	for _, way := range []struct {
		name   string
		record func()
	}{{"락 하나로 전체", c.whole}, {"락을 짧게", c.short}} {
		fmt.Print(way.name)
		for _, workers := range []int{1, 4, 8} {
			fmt.Printf("\t%d만 건", perSecond(way.record, workers)/10000)
		}
		fmt.Println()
	}
}
