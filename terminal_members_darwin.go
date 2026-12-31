package main

import (
	"os"

	"golang.org/x/sys/unix"
)

// Job control puts background jobs in separate process groups. Only enumerate
// this user's processes, once on shutdown. A detached session is not ours.
func stopSessionJobs(leader int) {
	procs, err := unix.SysctlKinfoProcSlice("kern.proc.uid", os.Getuid())
	if err != nil {
		return
	}
	for _, proc := range procs {
		pid := int(proc.Proc.P_pid)
		if pid <= 1 || pid == leader {
			continue
		}
		if sid, err := unix.Getsid(pid); err == nil && sid == leader {
			_ = unix.Kill(pid, unix.SIGKILL)
		}
	}
}
