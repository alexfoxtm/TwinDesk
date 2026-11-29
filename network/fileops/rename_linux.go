// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package fileops

import "golang.org/x/sys/unix"

// RenameNoReplace leaves both names untouched when the destination exists.
// Filesystems without RENAME_NOREPLACE support return an error without a fallback.
func RenameNoReplace(from, to string) error {
	return unix.Renameat2(unix.AT_FDCWD, from, unix.AT_FDCWD, to, unix.RENAME_NOREPLACE)
}
