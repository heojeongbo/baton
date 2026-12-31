package main

import (
	"path/filepath"

	"golang.org/x/sys/unix"
)

// Opening a protected parent such as Desktop for reading can require broader
// access than the file selected in Finder. Check every component atomically
// without requesting a descriptor for any ancestor.
func openRoleDescriptor(base, name string, directory bool) (int, error) {
	flags := unix.O_RDONLY | unix.O_NOFOLLOW_ANY | unix.O_CLOEXEC | unix.O_NONBLOCK | unix.O_NOCTTY
	if directory {
		flags |= unix.O_DIRECTORY
	}
	return unix.Open(filepath.Join(base, name), flags, 0)
}
