package download

import (
	"errors"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"os"
	"strings"
	"testing"
)

func with(o *fakeObject, change func(o *fakeObject)) *fakeObject {
	change(o)

	return o
}

func unreadable(o *fakeObject) { o.infoErr = errRefused }

func TestListsWhatIsUnreadableAndCopiesTheRest(t *testing.T) {
	cases := map[string]struct {
		broken *fakeObject
		path   string
		others map[string]string
	}{
		"a file whose information is unreadable": {
			with(file("a.jpg", "a"), unreadable), "/DCIM/a.jpg", nil,
		},
		"a file whose content is unreadable": {
			with(file("a.jpg", "a"), func(o *fakeObject) { o.readErr = errRefused }), "/DCIM/a.jpg", nil,
		},
		"a folder whose information is unreadable": {
			with(dir("Camera", file("c.jpg", "c")), unreadable), "/DCIM/Camera", nil,
		},
		"a folder whose content is unreadable": {
			with(dir("Camera", file("c.jpg", "c")), func(o *fakeObject) { o.childrenErr = errRefused }),
			"/DCIM/Camera", map[string]string{"DCIM/Camera/": ""},
		},
		"a file of a subfolder": {
			dir("Camera", with(file("c.jpg", "c"), unreadable), file("d.jpg", "d")),
			"/DCIM/Camera/c.jpg", map[string]string{"DCIM/Camera/": "", "DCIM/Camera/d.jpg": "d"},
		},
		"an unknown answer, when the device still answers": {
			with(file("a.jpg", "a"), func(o *fakeObject) { o.infoErr = errUnknown }), "/DCIM/a.jpg", nil,
		},
	}

	for name, c := range cases {
		c := c
		t.Run(name, func(t *testing.T) {
			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				device := newFakeDevice(dir("DCIM", c.broken, file("z.jpg", "z")), file("z.txt", "z"))
				destination := t.TempDir()
				want := map[string]string{"DCIM/": "", "DCIM/z.jpg": "z", "z.txt": "z"}
				for name, content := range c.others {
					want[name] = content
				}

				result := succeed(t, prepare(device, destination, isPreprocessed, "/DCIM", "/z.txt"))

				equal(t, "issues", issues(result), []string{c.path})
				equal(t, "copied", result.FilesCopied, int64(2+len(c.others)/2))
				equal(t, "files", files(t, destination), want)
			})
		})
	}
}

func TestListsTheFolderOfAnItemWithoutAName(t *testing.T) {
	broken := with(file("a.jpg", "a"), unreadable)
	broken.isNameless = true

	result := succeed(t, prepare(newFakeDevice(dir("DCIM", broken)), t.TempDir(), false, "/DCIM"))

	equal(t, "issues", issues(result), []string{"/DCIM"})
}

func TestListsAMissingSource(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		device := newFakeDevice(with(file("a.txt", "a"), unreadable), file("b.txt", "b"))
		destination := t.TempDir()

		result := succeed(t, prepare(device, destination, isPreprocessed, "/a.txt", "/missing.txt", "/b.txt"))

		equal(t, "issues", issues(result), []string{"/a.txt", "/missing.txt"})
		equal(t, "files", files(t, destination), map[string]string{"b.txt": "b"})
	})
}

// a source is found whatever its case
func TestListsASourceWhichIsFoundUnderAnotherName(t *testing.T) {
	device := newFakeDevice(file("a.txt", "lower"), file("A.txt", "upper"))
	destination := t.TempDir()

	result := succeed(t, prepare(device, destination, false, "/A.txt"))

	equal(t, "issues", issues(result), []string{"/A.txt"})
	equal(t, "files", files(t, destination), map[string]string{})
}

func TestDoesNotCopyASystemFileWhichIsSelected(t *testing.T) {
	destination := t.TempDir()

	result := succeed(t, prepare(newFakeDevice(file(".DS_Store", "x")), destination, false, "/.DS_Store"))

	equal(t, "issues", issues(result), []string{"/.DS_Store"})
	equal(t, "files", files(t, destination), map[string]string{})
}

func stopReason(err error) StopReason {
	var stop *StopError
	if errors.As(err, &stop) {
		return stop.Reason
	}

	return ""
}

func TestStopsWhenTheDeviceIsLost(t *testing.T) {
	unplugged := func(change func(o *fakeObject)) func(o *fakeObject) {
		return func(o *fakeObject) {
			o.isUnplugged = true
			change(o)
		}
	}
	lost := unplugged(func(o *fakeObject) { o.infoErr = errUnplug })

	cases := map[string]struct {
		broken  *fakeObject
		reason  StopReason
		message string
	}{
		"at the information of a file": {
			with(file("a.jpg", "a"), lost), DeviceLost, errUnplug.Error(),
		},
		"at the content of a file": {
			with(file("a.jpg", "a"), unplugged(func(o *fakeObject) { o.readErr = errUnplug })),
			DeviceLost, errUnplug.Error(),
		},
		"at the content of a folder": {
			with(dir("Camera"), unplugged(func(o *fakeObject) { o.childrenErr = errUnplug })),
			DeviceLost, errUnplug.Error(),
		},
		"with an unknown error": {
			with(file("a.jpg", "a"), unplugged(func(o *fakeObject) { o.infoErr = errUnknown })),
			DeviceLost, errUnknown.Error(),
		},
		"when its session is closed": {
			with(file("a.jpg", "a"), func(o *fakeObject) { o.infoErr = mtp.RCError(mtp.RC_SessionNotOpen) }),
			DeviceLost, "SessionNotOpen",
		},
		"when its storage is removed": {
			with(file("a.jpg", "a"), func(o *fakeObject) { o.infoErr = mtp.RCError(mtp.RC_StoreNotAvailable) }),
			StorageLost, "StoreNotAvailable",
		},
	}

	for name, c := range cases {
		c := c
		t.Run(name, func(t *testing.T) {
			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				device := newFakeDevice(dir("DCIM", c.broken, file("z.jpg", "z")), file("z.txt", "z"))

				r := prepare(device, t.TempDir(), isPreprocessed, "/DCIM", "/z.txt")
				_, err := r.run()

				equal(t, "reason", stopReason(err), c.reason)
				if err != nil && err.Error() != c.message {
					t.Errorf("got the message %q, want the first error %q", err, c.message)
				}
				for _, p := range r.progresses {
					if p.status == mtpx.Completed {
						t.Error("the download is reported as completed")
					}
				}
			})
		})
	}
}

func TestStopsWhenTheDeviceIsLostAtASource(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		lost := with(file("a.txt", "a"), func(o *fakeObject) { o.infoErr, o.isUnplugged = errUnplug, true })

		_, err := prepare(newFakeDevice(lost, file("b.txt", "b")), t.TempDir(), isPreprocessed, "/a.txt", "/b.txt").run()

		equal(t, "reason", stopReason(err), DeviceLost)
		if err != nil && !strings.Contains(err.Error(), errUnplug.Error()) {
			t.Errorf("got %q, want the first error", err)
		}
	})
}

// no device is reached: this one was never opened
func TestStopsWhenTheDeviceIsNotOpen(t *testing.T) {
	_, err := Files(&mtp.Device{}, Options{Sources: []string{"/DCIM"}, Destination: t.TempDir()})

	equal(t, "reason", stopReason(err), DeviceLost)
}

func TestStopsWhenTheDestinationIsUnusable(t *testing.T) {
	cases := map[string]struct {
		prepare func(t *testing.T, destination string)
		reason  StopReason
	}{
		"as it is a file": {
			func(t *testing.T, destination string) { write(t, destination, "x") }, LocalFailure,
		},
		"as it is read only": {
			func(t *testing.T, destination string) {
				if err := os.Mkdir(destination, 0555); err != nil {
					t.Fatal(err)
				}
			},
			LocalPermission,
		},
	}

	for name, c := range cases {
		c := c
		t.Run(name, func(t *testing.T) {
			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				for _, source := range []string{"/DCIM", "/z.txt"} {
					destination := t.TempDir() + "/destination"
					c.prepare(t, destination)
					device := newFakeDevice(dir("DCIM", file("a.jpg", "a")), file("z.txt", "z"))

					_, err := prepare(device, destination, isPreprocessed, source).run()

					equal(t, "reason for "+source, stopReason(err), c.reason)
					if err != nil && strings.Contains(err.Error(), destination) {
						t.Errorf("the error %q has a path", err)
					}
				}
			})
		})
	}
}

func TestStopsWhenTheDestinationIsRemoved(t *testing.T) {
	destination := t.TempDir() + "/destination"
	removed := with(file("a.txt", "a"), func(o *fakeObject) {
		o.onRead = func() { _ = os.RemoveAll(destination) }
	})

	_, err := prepare(newFakeDevice(removed, file("b.txt", "b")), destination, false, "/a.txt", "/b.txt").run()

	equal(t, "reason", stopReason(err), LocalNotFound)
	if _, err := os.Stat(destination); err == nil {
		t.Error("the destination was created again")
	}
}

func TestListsAFolderWhichCannotBeCreated(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		device := newFakeDevice(
			dir("DCIM", dir("Camera", file("a.jpg", "a"), dir("sub", file("b.jpg", "b")))), file("z.txt", "z"),
		)
		destination := t.TempDir()
		write(t, destination+"/DCIM/Camera", "a file of the Mac")

		result := succeed(t, prepare(device, destination, isPreprocessed, "/DCIM", "/z.txt"))

		equal(t, "issues", issues(result), []string{"/DCIM/Camera"})
		equal(t, "files", files(t, destination), map[string]string{
			"DCIM/": "", "DCIM/Camera": "a file of the Mac", "z.txt": "z",
		})
	})
}

func TestStopsWhenTheAppRefusesTheProgress(t *testing.T) {
	refused := errors.New("refused")
	device := newFakeDevice(file("a.txt", strings.Repeat("a", 100000)), file("b.txt", "b"))
	r := prepare(device, t.TempDir(), false, "/a.txt", "/b.txt")
	r.progress.report = func(_ *mtpx.ProgressInfo, _ error) error { return refused }

	_, err := r.run()

	equal(t, "error", err, refused)
	equal(t, "whether the session is broken", device.isLost, false)
}
