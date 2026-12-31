package download

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

var bigContent = strings.Repeat("0123456789", 10000)

// brokenFile fails as a full disk, or when it is closed
type brokenFile struct {
	localFile
	written  int
	capacity int
	writeErr error
	closeErr error
}

func (b *brokenFile) Write(p []byte) (int, error) {
	if b.writeErr != nil && b.written+len(p) > b.capacity {
		return 0, b.writeErr
	}
	b.written += len(p)

	return b.localFile.Write(p)
}

func (b *brokenFile) Close() error {
	if err := b.localFile.Close(); err != nil {
		return err
	}

	return b.closeErr
}

// breakFiles gives the errors of [broken] to the first created file only
func breakFiles(r *run, broken brokenFile) {
	create := r.createFile
	isBroken := false

	r.createFile = func(folder string) (localFile, error) {
		f, err := create(folder)
		if err != nil || isBroken {
			return f, err
		}
		isBroken = true
		b := broken
		b.localFile = f

		return &b, nil
	}
}

func TestReportsAnErrorOfTheDisk(t *testing.T) {
	diskFull := &os.PathError{Op: "write", Path: "/secret", Err: syscall.ENOSPC}
	tooBig := &os.PathError{Op: "write", Path: "/secret", Err: syscall.EFBIG}

	cases := map[string]struct {
		broken   brokenFile
		contents []string
		reason   StopReason
	}{
		"when the disk is full": {
			brokenFile{writeErr: diskFull}, []string{"a", strings.Repeat("a", 5000), bigContent}, LocalFailure,
		},
		"when the disk becomes full": {
			brokenFile{writeErr: diskFull, capacity: 20000}, []string{bigContent}, LocalFailure,
		},
		"when the disk is found full at the end": {
			brokenFile{closeErr: diskFull}, []string{"", "a", bigContent}, LocalFailure,
		},
		"when the file is too big for the disk": {
			brokenFile{writeErr: tooBig}, []string{"a", bigContent}, "",
		},
		"when the file cannot be closed": {
			brokenFile{closeErr: errors.New("close")}, []string{"", "a", bigContent}, "",
		},
	}

	for name, c := range cases {
		c := c
		t.Run(name, func(t *testing.T) {
			for _, content := range c.contents {
				device := newFakeDevice(file("a.txt", content), file("b.txt", "b"))
				destination := t.TempDir()
				write(t, destination+"/a.txt", "old")
				r := prepare(device, destination, false, "/a.txt", "/b.txt")
				breakFiles(r, c.broken)

				result, err := r.run()

				equal(t, "whether the session is broken", device.isLost, false)
				equal(t, "reason", stopReason(err), c.reason)
				want := map[string]string{"a.txt": "old"}
				if c.reason == "" {
					want["b.txt"] = "b"
					equal(t, "issues", issues(result), []string{"/a.txt"})
				}
				equal(t, "files", files(t, destination), want)
				for _, issue := range result.Issues {
					if strings.Contains(issue.Reason, "/") {
						t.Errorf("the reason %q has a path", issue.Reason)
					}
				}
			}
		})
	}
}

func TestDoesNotReadAFileWhichIsBiggerThanTheFreeSpace(t *testing.T) {
	device := newFakeDevice(file("a.txt", "12345"), file("b.txt", "123456"), file("c.txt", "c"))
	destination := t.TempDir()
	r := prepare(device, destination, false, "/a.txt", "/b.txt", "/c.txt")
	r.freeSpace = func(folder string) (int64, bool) {
		equal(t, "folder", folder, destination)

		return 5, true
	}

	_, err := r.run()

	equal(t, "reason", stopReason(err), LocalFailure)
	equal(t, "whether the disk is full", errors.Is(err, syscall.ENOSPC), true)
	equal(t, "read files", device.reads, []string{"a.txt"})
}

func TestReadsAFileWhenTheFreeSpaceIsUnknown(t *testing.T) {
	device := newFakeDevice(file("a.txt", "a"))
	r := prepare(device, t.TempDir(), false, "/a.txt")
	r.freeSpace = func(_ string) (int64, bool) { return 0, false }

	equal(t, "result", succeed(t, r), Result{FilesCopied: 1})
}

func TestMeasuresTheFreeSpace(t *testing.T) {
	free, isKnown := freeSpace(t.TempDir())
	if !isKnown || free <= 0 {
		t.Errorf("got %d, %v", free, isKnown)
	}

	_, isKnown = freeSpace("/missing")
	equal(t, "whether it is known without a folder", isKnown, false)
}

func TestComparesTheSizeOfTheFiles(t *testing.T) {
	const announced = 5000
	always := func(size uint32) func() uint32 { return func() uint32 { return size } }
	// the size which is read before the file, then after it
	changed := func(before, after uint32) func(o *fakeObject) {
		return func(o *fakeObject) {
			isRead := false
			o.onRead = func() { isRead = true }
			o.size = func() uint32 {
				if isRead {
					return after
				}

				return before
			}
		}
	}
	const isToCheck, isFailed = true, false

	cases := map[string]struct {
		length int
		change func(o *fakeObject)
		// nil without an issue
		issue interface{}
	}{
		"the announced one":                {announced, changed(announced, announced), nil},
		"an incomplete file":               {announced - 1, changed(announced, announced), isFailed},
		"an empty file":                    {0, changed(announced, announced), isFailed},
		"a file which became smaller":      {announced - 1, changed(announced, announced-1), nil},
		"a file which became even smaller": {announced - 1, changed(announced, announced-2), isToCheck},
		"a bigger file":                    {announced + 1, changed(announced, announced), isToCheck},
		"an incomplete file, whose size is then unreadable": {announced - 1, func(o *fakeObject) {
			o.size = always(announced)
			o.onRead = func() { o.infoErr = errRefused }
		}, isFailed},
		"a size in the property": {announced, func(o *fakeObject) {
			o.size, o.sizeProp = always(0xffffffff), uint64(announced)
		}, nil},
		"an incomplete file, with a size in the property": {announced, func(o *fakeObject) {
			o.size, o.sizeProp = always(0xffffffff), uint64(announced+1)
		}, isFailed},
		"an unknown size": {announced, func(o *fakeObject) { o.size = always(0xffffffff) }, nil},
	}

	for name, c := range cases {
		c := c
		t.Run(name, func(t *testing.T) {
			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				content := strings.Repeat("a", c.length)
				device := newFakeDevice(dir("DCIM", with(file("a.jpg", content), c.change), file("b.jpg", "b")))
				destination := t.TempDir()
				write(t, destination+"/DCIM/a.jpg", "old")
				want := map[string]string{"DCIM/": "", "DCIM/a.jpg": content, "DCIM/b.jpg": "b"}
				copied := int64(2)
				if c.issue == isFailed {
					want["DCIM/a.jpg"] = "old"
					copied = 1
				}

				result := succeed(t, prepare(device, destination, isPreprocessed, "/DCIM"))

				equal(t, "files", files(t, destination), want)
				equal(t, "copied", result.FilesCopied, copied)
				if c.issue == nil {
					equal(t, "issues", issues(result), []string{})

					return
				}
				equal(t, "issues", issues(result), []string{"/DCIM/a.jpg"})
				if len(result.Issues) > 0 {
					equal(t, "whether it is copied", result.Issues[0].IsCopied, c.issue)
				}
			})
		})
	}
}

func TestStopsWhenTheDeviceIsLostAfterAnIncompleteFile(t *testing.T) {
	broken := with(file("a.txt", "a"), func(o *fakeObject) {
		o.size = func() uint32 { return 2 }
		o.onRead = func() { o.infoErr, o.isUnplugged = errUnplug, true }
	})

	_, err := prepare(newFakeDevice(broken), t.TempDir(), false, "/a.txt").run()

	equal(t, "reason", stopReason(err), DeviceLost)
}

func TestWritesToAShortHiddenFileUntilTheEnd(t *testing.T) {
	name := strings.Repeat("a", 251) + ".jpg"
	destination := t.TempDir()
	var during map[string]string
	big := with(file(name, bigContent), func(o *fakeObject) {
		o.onRead = func() { during = files(t, destination) }
	})
	write(t, destination+"/"+name, "old")

	succeed(t, prepare(newFakeDevice(big), destination, false, "/"+name))

	equal(t, "content during the copy", during[name], "old")
	delete(during, name)
	equal(t, "number of temporary files", len(during), 1)
	for temporary := range during {
		if !strings.HasPrefix(temporary, ".") || len(temporary) > 32 {
			t.Errorf("got the temporary file %q", temporary)
		}
	}
	equal(t, "files", files(t, destination), map[string]string{name: bigContent})
}

func TestKeepsTheOldFileWhenItsCopyFails(t *testing.T) {
	for name, err := range map[string]error{"unreadable": errRefused, "lost": errUnplug} {
		broken := with(file("a.txt", bigContent), func(o *fakeObject) {
			o.readErr, o.isUnplugged = err, err == errUnplug
		})
		destination := t.TempDir()
		write(t, destination+"/a.txt", "old")

		_, _ = prepare(newFakeDevice(broken), destination, false, "/a.txt").run()

		equal(t, name, files(t, destination), map[string]string{"a.txt": "old"})
	}
}

func modeOf(t *testing.T, name string) os.FileMode {
	t.Helper()

	fi, err := os.Lstat(name)
	if err != nil {
		t.Fatal(err)
	}

	return fi.Mode()
}

func TestKeepsTheRightsOfTheFiles(t *testing.T) {
	previous := syscall.Umask(0027)
	defer syscall.Umask(previous)

	destination := t.TempDir()
	write(t, destination+"/old.txt", "old")
	if err := os.Chmod(destination+"/old.txt", 0755); err != nil {
		t.Fatal(err)
	}

	device := newFakeDevice(file("old.txt", "a"), file("new.txt", "b"))
	succeed(t, prepare(device, destination, false, "/old.txt", "/new.txt"))

	equal(t, "files", files(t, destination), map[string]string{"old.txt": "a", "new.txt": "b"})
	equal(t, "rights of a replaced file", modeOf(t, destination+"/old.txt"), os.FileMode(0755))
	equal(t, "rights of a new file", modeOf(t, destination+"/new.txt"), os.FileMode(0640))
}

func TestDoesNotReplaceAProtectedFile(t *testing.T) {
	destination := t.TempDir()
	write(t, destination+"/a.txt", "old")
	if err := os.Chmod(destination+"/a.txt", 0444); err != nil {
		t.Fatal(err)
	}
	device := newFakeDevice(file("a.txt", "a"), file("b.txt", "b"))

	result := succeed(t, prepare(device, destination, false, "/a.txt", "/b.txt"))

	equal(t, "issues", issues(result), []string{"/a.txt"})
	equal(t, "files", files(t, destination), map[string]string{"a.txt": "old", "b.txt": "b"})
	equal(t, "read files", device.reads, []string{"b.txt"})
}

func TestReplacesTheTargetOfASymbolicLink(t *testing.T) {
	links := map[string]string{
		"to a file":         "../elsewhere/target.txt",
		"to another link":   "../elsewhere/link.txt",
		"to a missing file": "../elsewhere/missing.txt",
	}

	for name, link := range links {
		link := link
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			destination := root + "/destination"
			write(t, root+"/elsewhere/target.txt", "old")
			write(t, destination+"/kept.txt", "kept")
			for name, target := range map[string]string{
				root + "/elsewhere/link.txt": "target.txt", destination + "/a.txt": link,
			} {
				if err := os.Symlink(target, name); err != nil {
					t.Fatal(err)
				}
			}

			succeed(t, prepare(newFakeDevice(file("a.txt", "new")), destination, false, "/a.txt"))

			equal(t, "whether it is still a link", modeOf(t, destination+"/a.txt")&os.ModeSymlink != 0, true)
			content, _ := os.ReadFile(filepath.Join(destination, link))
			equal(t, "content of its target", string(content), "new")
			entries, _ := os.ReadDir(destination)
			equal(t, "number of files", len(entries), 2)
		})
	}
}

func TestListsAFileWhoseLinkIsALoop(t *testing.T) {
	destination := t.TempDir()
	if err := os.Symlink("a.txt", destination+"/a.txt"); err != nil {
		t.Fatal(err)
	}

	result := succeed(t, prepare(newFakeDevice(file("a.txt", "a")), destination, false, "/a.txt"))

	equal(t, "issues", issues(result), []string{"/a.txt"})
}

func TestDoesNotReplaceAFolder(t *testing.T) {
	destination := t.TempDir()
	write(t, destination+"/a.txt/kept.txt", "kept")
	device := newFakeDevice(file("a.txt", "a"))

	result := succeed(t, prepare(device, destination, false, "/a.txt"))

	equal(t, "issues", issues(result), []string{"/a.txt"})
	equal(t, "files", files(t, destination), map[string]string{"a.txt/": "", "a.txt/kept.txt": "kept"})
	equal(t, "read files", device.reads, []string(nil))
}

// `..` starts from the folder where the link is, not from the one of its path
func TestFollowsALinkInsideALinkedFolder(t *testing.T) {
	root := t.TempDir()
	write(t, root+"/elsewhere/target.txt", "old")
	write(t, root+"/destination/target.txt", "kept")
	if err := os.Mkdir(root+"/elsewhere/Camera", 0755); err != nil {
		t.Fatal(err)
	}
	for name, target := range map[string]string{
		"/destination/Camera": "../elsewhere/Camera", "/elsewhere/Camera/a.txt": "../target.txt",
	} {
		if err := os.Symlink(target, root+name); err != nil {
			t.Fatal(err)
		}
	}

	device := newFakeDevice(dir("Camera", file("a.txt", "new")))
	succeed(t, prepare(device, root+"/destination", false, "/Camera"))

	for name, want := range map[string]string{"/elsewhere/target.txt": "new", "/destination/target.txt": "kept"} {
		content, _ := os.ReadFile(root + name)
		equal(t, name, string(content), want)
	}
}

// such as a folder of another user, on a shared disk
func TestCopiesTheContentOfAFolderWhoseDateIsProtected(t *testing.T) {
	const appendOnly = 4
	destination := t.TempDir()
	folder := destination + "/DCIM/Camera"
	write(t, folder+"/kept.jpg", "kept")
	if err := syscall.Chflags(folder, appendOnly); err != nil {
		t.Fatal(err)
	}
	defer syscall.Chflags(folder, 0)
	device := newFakeDevice(dir("DCIM", dir("Camera", dir("empty"))))

	result := succeed(t, prepare(device, destination, false, "/DCIM"))

	equal(t, "issues", issues(result), []string{})
	equal(t, "files", files(t, destination), map[string]string{
		"DCIM/": "", "DCIM/Camera/": "", "DCIM/Camera/kept.jpg": "kept", "DCIM/Camera/empty/": "",
	})
}
