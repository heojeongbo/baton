package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// One full page stays in the live tail for model context when older pages roll out.
const pageSize = 24

type historyBody struct {
	Messages   []Message   `json:"messages"`
	Activities []*Activity `json:"activities"`
}

func (a *App) historyPath(id, file string) string {
	return filepath.Join(a.dir, "history", id, file+".json")
}
func (a *App) readBody(t *Thread) (historyBody, error) {
	if !t.Saved {
		return historyBody{t.Messages, t.Activities}, nil
	}
	var body historyBody
	if !identifier.MatchString(t.ID) {
		return body, errors.New("대화 ID 오류")
	}
	buf, err := os.ReadFile(a.historyPath(t.ID, "recent"))
	if err != nil {
		return body, fmt.Errorf("대화 기록 열기: %w", err)
	}
	if err = json.Unmarshal(buf, &body); err != nil {
		return body, fmt.Errorf("대화 기록 읽기: %w", err)
	}
	return body, nil
}

// Stage immutable copies under mu, then write them without blocking job updates.
// A failed write leaves the original in memory for a retry. saveMu serializes writers.
func (a *App) archive() error {
	type pending struct {
		t      *Thread
		offset int
		closed bool
		body   historyBody
	}
	var queue []pending
	a.mu.Lock()
	for _, t := range a.state.Threads {
		if t.Saved || busy(t.Status) && len(t.Messages) < 2*pageSize {
			continue
		}
		q := pending{t: t, offset: t.Older, closed: !busy(t.Status), body: historyBody{Messages: slices.Clone(t.Messages)}}
		if q.closed {
			q.body.Activities = t.Activities
		}
		queue = append(queue, q)
	}
	a.mu.Unlock()
	for _, q := range queue {
		id := q.t.ID
		if !identifier.MatchString(id) {
			return errors.New("대화 ID 오류")
		}
		if err := os.MkdirAll(filepath.Dir(a.historyPath(id, "recent")), 0700); err != nil {
			return err
		}
		write := func(name string, v any) error {
			buf, err := json.Marshal(v)
			if err != nil {
				return err
			}
			return atomicWrite(a.historyPath(id, name), buf)
		}
		n := 0
		for len(q.body.Messages) >= pageSize*2 {
			if err := write(strconv.Itoa(q.offset+n), q.body.Messages[:pageSize]); err != nil {
				return err
			}
			n += pageSize
			q.body.Messages = q.body.Messages[pageSize:]
		}
		if q.closed {
			if err := write("recent", q.body); err != nil {
				return err
			}
		}
		a.mu.Lock()
		t := q.t
		t.Older += n
		if q.closed && !busy(t.Status) && len(t.Messages) == n+len(q.body.Messages) {
			t.Messages = nil
			t.Activities = nil
			t.Saved = true
		} else if n > 0 {
			t.Messages = slices.Clone(t.Messages[n:])
		}
		a.mu.Unlock()
	}
	return nil
}

// Snapshot delivers a sidebar index and only the selected conversation body.
func (a *App) Snapshot(selected string) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.state
	state.Catalog = providerCatalog()
	state.Threads = make([]*Thread, 0, len(a.state.Threads))
	for _, t := range a.state.Threads {
		row := *t
		row.Activities = []*Activity{}
		row.Messages = []Message{}
		if t.ID == selected {
			body, err := a.readBody(t)
			if err != nil {
				return "", err
			}
			row.Activities = body.Activities
			row.Messages = body.Messages
		} else {
			row.Stages = []string{}
			row.Reason = ""
			for _, act := range t.Activities {
				if act.Status == "running" {
					row.Activities = append(row.Activities, act)
				}
			}
		}
		state.Threads = append(state.Threads, &row)
	}
	data, err := json.Marshal(struct {
		State
		PageSize int `json:"page_size"`
	}{state, pageSize})
	if err != nil {
		return "", fmt.Errorf("실행 상태 인코딩: %w", err)
	}
	return string(data), nil
}

func (a *App) readPage(id string, start int) ([]Message, error) {
	var page []Message
	data, err := os.ReadFile(a.historyPath(id, strconv.Itoa(start)))
	if err != nil {
		return nil, fmt.Errorf("이전 기록 열기: %w", err)
	}
	if err = json.Unmarshal(data, &page); err != nil {
		return nil, fmt.Errorf("이전 기록 읽기: %w", err)
	}
	return page, nil
}

func (a *App) Previous(id string, before int) ([]Message, error) {
	a.mu.Lock()
	valid := identifier.MatchString(id) && before > 0 && before%pageSize == 0 && slices.ContainsFunc(a.state.Threads, func(t *Thread) bool { return t.ID == id && t.Older >= before })
	a.mu.Unlock()
	if !valid {
		return nil, errors.New("대화 범위를 확인하세요")
	}
	return a.readPage(id, before-pageSize)
}

type SearchHit struct {
	ID    string `json:"id"`
	Index int    `json:"index"`
}

// Search returns the newest matching position per thread, never message bodies.
// Message indices remain stable when the live tail moves to archived pages.
func (a *App) Search(query string) ([]SearchHit, error) {
	query = strings.ToLower(strings.TrimSpace(query))
	matches := []SearchHit{}
	if query == "" {
		return matches, nil
	}
	a.mu.Lock()
	threads := make([]Thread, len(a.state.Threads))
	for i, t := range a.state.Threads {
		threads[i] = *t
		threads[i].Activities = nil
	}
	a.mu.Unlock()
	locate := func(messages []Message, start int) int {
		for i := len(messages) - 1; i >= 0; i-- {
			if strings.Contains(strings.ToLower(messages[i].Text), query) {
				return start + i
			}
		}
		return -1
	}
	for _, t := range threads {
		if !identifier.MatchString(t.ID) {
			continue
		}
		body, err := a.readBody(&t)
		if err != nil {
			return nil, err
		}
		index := locate(body.Messages, t.Older)
		for i := t.Older - pageSize; index < 0 && i >= 0; i -= pageSize {
			page, err := a.readPage(t.ID, i)
			if err != nil {
				return nil, err
			}
			index = locate(page, i)
		}
		if index >= 0 {
			matches = append(matches, SearchHit{ID: t.ID, Index: index})
		}
	}
	return matches, nil
}
