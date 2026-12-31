package download

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const (
	newDirectoryMode = 0755

	temporaryPrefix   = ".openlkmtp-"
	temporaryAttempts = 10

	// as many as macOS follows
	maxLinks = 32
)

var (
	errNotAFile = errors.New("a folder or a special file has the same name")
	errDiskFull = error(syscall.ENOSPC)
)

// localFile is the part of [os.File] which a copy needs.
type localFile interface {
	io.WriteCloser
	Name() string
}

// localTarget is where a file ends up, once the symbolic links are followed.
type localTarget struct {
	name   string
	folder string

	// the file to replace, or nil
	old os.FileInfo
}

// fileId is what [os.SameFile] compares: a disk may ignore the case or the
// encoding of the names.
type fileId struct {
	device int32
	inode  uint64
}

func idOf(fi os.FileInfo) fileId {
	stat, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return fileId{}
	}

	return fileId{device: stat.Dev, inode: stat.Ino}
}

// findTarget fails when the file cannot be replaced, before it is received.
func findTarget(name string) (localTarget, error) {
	// the names are not cleaned: `..` may follow a link to a folder
	for links := 0; links <= maxLinks; links++ {
		target := localTarget{name: name, folder: name[:strings.LastIndex(name, "/")]}
		if target.folder == "" {
			target.folder = "/"
		}

		fi, err := os.Lstat(name)
		if errors.Is(err, os.ErrNotExist) {
			return target, nil
		}
		if err != nil {
			return target, err
		}

		if fi.Mode()&os.ModeSymlink != 0 {
			link, err := os.Readlink(name)
			if err != nil {
				return target, err
			}

			if !filepath.IsAbs(link) {
				link = target.folder + "/" + link
			}
			name = link

			continue
		}

		target.old = fi

		return target, checkReplaceable(target)
	}

	return localTarget{}, syscall.ELOOP
}

// checkReplaceable keeps the files which are protected: a rename ignores it
func checkReplaceable(target localTarget) error {
	if !target.old.Mode().IsRegular() {
		return errNotAFile
	}

	f, err := os.OpenFile(target.name, os.O_WRONLY, 0)
	if err != nil {
		return err
	}

	return f.Close()
}

// createTemporaryFile has the default rights of a new file, unlike the ones of
// [os.CreateTemp]. Its name is short, as the one of the target may be as long as
// the disk allows.
func createTemporaryFile(folder string) (localFile, error) {
	var err error

	for attempt := 0; attempt < temporaryAttempts; attempt++ {
		suffix := make([]byte, 4)
		if _, err = rand.Read(suffix); err != nil {
			return nil, err
		}

		var f *os.File
		name := filepath.Join(folder, temporaryPrefix+hex.EncodeToString(suffix))
		f, err = os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0666)
		if err == nil {
			return f, nil
		}
		if !errors.Is(err, os.ErrExist) {
			break
		}
	}

	return nil, err
}

// keepRights gives a new file the rights of the one which it replaces
func keepRights(name string, target localTarget) error {
	if target.old == nil {
		return nil
	}

	fi, err := os.Stat(name)
	if err != nil {
		return err
	}

	// some disks have the same rights for all of their files
	if fi.Mode().Perm() == target.old.Mode().Perm() {
		return nil
	}

	return os.Chmod(name, target.old.Mode().Perm())
}

// absorber keeps the first error of a file, and goes on without writing: the
// device must be read until the end of the file to stay usable.
type absorber struct {
	file     io.Writer
	received int64
	err      error
}

func (a *absorber) Write(p []byte) (int, error) {
	a.received += int64(len(p))

	if a.err == nil {
		_, a.err = a.file.Write(p)
	}

	return len(p), nil
}

// freeSpace is unknown on the disks which do not tell their size
func freeSpace(folder string) (size int64, isKnown bool) {
	stat := syscall.Statfs_t{}
	if err := syscall.Statfs(folder, &stat); err != nil || stat.Blocks == 0 {
		return 0, false
	}

	free := stat.Bavail * uint64(stat.Bsize)
	if free > math.MaxInt64 {
		return math.MaxInt64, true
	}

	return int64(free), true
}

// makeDirectory creates a folder, or keeps the content of the existing one. A
// selected folder keeps its own date, as go-mtpx does.
func makeDirectory(i item) error {
	if err := os.Mkdir(i.target, newDirectoryMode); err != nil {
		if fi, statErr := os.Stat(i.target); statErr != nil || !fi.IsDir() {
			return err
		}
	}

	if !i.isSource {
		// the content of the folder can still be copied without its date
		_ = restoreDate(i.target, i.ModTime)
	}

	return nil
}

func restoreDate(name string, modTime time.Time) error {
	return os.Chtimes(name, time.Now(), modTime)
}
