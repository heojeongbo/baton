//go:build !darwin

package main

import (
	"os"
	"strconv"

	"golang.org/x/sys/unix"
)

func stopSessionJobs(leader int) {
	entries, _ := os.ReadDir("/proc")
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || pid <= 1 || pid == leader {
			continue
		}
		if sid, err := unix.Getsid(pid); err == nil && sid == leader {
			_ = unix.Kill(pid, unix.SIGKILL)
		}
	}
}
