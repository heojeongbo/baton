//go:build !darwin

package main

import (
	"strings"

	"golang.org/x/sys/unix"
)

// Walk components with pinned parent descriptors where O_NOFOLLOW_ANY is unavailable.
func openRoleDescriptor(base, name string, directory bool) (int, error) {
	const flags = unix.O_RDONLY | unix.O_NOFOLLOW | unix.O_CLOEXEC | unix.O_NONBLOCK | unix.O_NOCTTY
	fd, err := unix.Open(base, flags|unix.O_DIRECTORY, 0)
	if err != nil {
		return -1, err
	}
	if name != "." {
		parts := strings.Split(name, "/")
		for i, part := range parts {
			mode := flags
			if directory || i < len(parts)-1 {
				mode |= unix.O_DIRECTORY
			}
			next, err := unix.Openat(fd, part, mode, 0)
			_ = unix.Close(fd)
			if err != nil {
				return -1, err
			}
			fd = next
		}
	}
	return fd, nil
}
