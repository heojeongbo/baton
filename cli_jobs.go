//go:build cli

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// This record deliberately omits prompts, reports, tool output and full paths.
// A held file lock, not a timestamp or PID lookup, proves the run is live.
type cliJob struct {
	Project     string
	Workflow    string
	PID         int
	Started     int64
	Updated     int64
	Status      string
	Workers     []string
	ManualPause bool `json:",omitempty"`
}

func workerLabel(role, provider, model, effort string) string {
	if model == "" {
		model = "default"
	}
	if effort == "" {
		effort = "default"
	}
	return fmt.Sprintf("%s · %s · model %s · effort %s", role, provider, model, effort)
}

func (s cliJob) line() string {
	workers := strings.Join(s.Workers, " + ")
	if workers == "" {
		workers = "between stages"
	}
	if s.Status == "paused" {
		workers = "awaiting approval"
		if s.ManualPause {
			workers = "awaiting /resume"
		}
	} else if s.Status == "running" && s.ManualPause {
		workers += " · pause requested"
	}
	elapsed := time.Since(time.UnixMilli(s.Started)).Truncate(time.Second)
	return terminalText(fmt.Sprintf("%s [%d] · %s · %s · %s · elapsed %s · updated %s", s.Project, s.PID, s.Workflow, s.Status, workers, elapsed, time.UnixMilli(s.Updated).Format("15:04:05")))
}

func newJobFile(base string) (*os.File, error) {
	dir := filepath.Join(base, "live")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(dir, "run-*.json")
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		removeJobFile(f)
		return nil, err
	}
	return f, nil
}

func removeJobFile(f *os.File) {
	_ = os.Remove(f.Name())
	_ = f.Close()
}

func writeJobFile(f *os.File, s cliJob) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	// Keep the inode and lock stable. Readers decode the first JSON value,
	// even if a shorter update has not yet truncated the previous tail.
	if _, err = f.WriteAt(append(data, '\n'), 0); err != nil {
		return err
	}
	return f.Truncate(int64(len(data) + 1))
}

func readLiveJob(path string) (cliJob, bool) {
	var s cliJob
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return s, false
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return s, false
	}
	if !errors.Is(syscall.Flock(int(f.Fd()), syscall.LOCK_SH|syscall.LOCK_NB), syscall.EWOULDBLOCK) {
		return s, false
	}
	err = json.NewDecoder(io.LimitReader(f, 64<<10)).Decode(&s)
	return s, err == nil && s.PID > 0 && s.Started > 0
}

func listCLIJobs(base string, out io.Writer) error {
	dir := filepath.Join(base, "live")
	entries, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	count := 0
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.HasPrefix(entry.Name(), "run-") || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		if s, live := readLiveJob(filepath.Join(dir, entry.Name())); live {
			fmt.Fprintln(out, s.line())
			count++
		}
	}
	fmt.Fprintf(out, "%d active Baton CLI runs\n", count)
	return nil
}
