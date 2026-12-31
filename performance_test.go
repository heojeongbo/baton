package main

import (
	"fmt"
	"strings"
	"testing"
)

func historyFixture(count, messages int) State {
	state := State{Projects: []Project{{ID: "p", Name: "demo"}}, Threads: make([]*Thread, count)}
	text := strings.Repeat("sample entry 12 ", 64)
	for i := range count {
		t := &Thread{ID: fmt.Sprintf("t%d", i), Project: "p", Status: "completed", Title: "test", Messages: make([]Message, messages), Activities: []*Activity{}, Stages: []string{}}
		for j := range messages {
			t.Messages[j] = Message{Text: text, Role: "assistant"}
		}
		state.Threads[i] = t
	}
	return state
}

func BenchmarkSnapshot(b *testing.B) {
	a := &App{state: historyFixture(100, 120), dir: b.TempDir()}
	if err := a.archive(); err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		data, err := a.Snapshot("t0")
		if err != nil {
			b.Fatal(err)
		}
		b.ReportMetric(float64(len(data)), "wire-B/op")
	}
}
