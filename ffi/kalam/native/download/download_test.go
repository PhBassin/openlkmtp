package download

import (
	"github.com/ganeshrvel/go-mtpx"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCopiesTheSourcesAndTheirContent(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		big := strings.Repeat("0123456789", 5000)
		device := newFakeDevice(
			dir("DCIM",
				dir("Camera", file("a.jpg", big), file(".DS_Store", "x"), dir("empty")),
				file("b.jpg", "b"),
			),
			dir("nothing"),
			file("c.txt", ""),
			file("not selected.txt", "d"),
		)
		destination := t.TempDir()
		write(t, destination+"/DCIM/kept.jpg", "kept")
		write(t, destination+"/DCIM/b.jpg", "a longer content")

		r := prepare(device, destination, isPreprocessed, "/DCIM", "/nothing", "/c.txt")

		equal(t, "result", succeed(t, r), Result{FilesCopied: 3})
		equal(t, "files", files(t, destination), map[string]string{
			"DCIM/":              "",
			"DCIM/Camera/":       "",
			"DCIM/Camera/a.jpg":  big,
			"DCIM/Camera/empty/": "",
			"DCIM/b.jpg":         "b",
			"DCIM/kept.jpg":      "kept",
			"nothing/":           "",
			"c.txt":              "",
		})
	})
}

func TestCopiesASourceOfASubfolderToTheDestination(t *testing.T) {
	device := newFakeDevice(dir("DCIM", dir("Camera", file("a.jpg", "a"))))
	destination := filepath.Join(t.TempDir(), "new", "folder")

	succeed(t, prepare(device, destination, false, "/DCIM/Camera/"))

	equal(t, "files", files(t, destination), map[string]string{"Camera/": "", "Camera/a.jpg": "a"})
}

func TestCopiesTheContentOfTheRoot(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		device := newFakeDevice(dir("DCIM", file("a.jpg", "a")), file("b.txt", "b"))
		destination := t.TempDir()

		succeed(t, prepare(device, destination, isPreprocessed, "/"))

		equal(t, "files", files(t, destination), map[string]string{
			"DCIM/": "", "DCIM/a.jpg": "a", "b.txt": "b",
		})
	})
}

func TestRestoresTheDates(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		device := newFakeDevice(dir("DCIM", dir("empty"), file("a.jpg", "a")))
		destination := t.TempDir()

		succeed(t, prepare(device, destination, isPreprocessed, "/DCIM"))

		for _, name := range []string{"DCIM/empty", "DCIM/a.jpg"} {
			var date time.Time
			if fi, err := os.Stat(filepath.Join(destination, name)); err == nil {
				date = fi.ModTime().UTC()
			}
			equal(t, name, date, modTime)
		}
	})
}

func TestReportsItsProgress(t *testing.T) {
	device := newFakeDevice(dir("DCIM",
		dir("Camera", file("a.jpg", strings.Repeat("a", 1000))),
		file("b.jpg", strings.Repeat("b", 1000)),
		file(".DS_Store", "x"),
	))

	t.Run("with preprocessing", func(t *testing.T) {
		r := prepare(device, t.TempDir(), true, "/DCIM")
		succeed(t, r)

		file := func(sent int64, percent float32) mtpx.TransferSizeInfo {
			return mtpx.TransferSizeInfo{Total: 1000, Sent: sent, Progress: percent}
		}
		bulk := func(sent int64, percent float32) mtpx.TransferSizeInfo {
			return mtpx.TransferSizeInfo{Total: 2000, Sent: sent, Progress: percent}
		}

		equal(t, "preprocessed", r.preprocessed, []string{"/DCIM/Camera/a.jpg", "/DCIM/b.jpg"})
		equal(t, "progress", r.progresses, []progress{
			{"/DCIM/Camera/a.jpg", 2, 1, 0, 0, file(500, 50), bulk(500, 25), mtpx.InProgress},
			{"/DCIM/Camera/a.jpg", 2, 1, 0, 0, file(1000, 100), bulk(1000, 50), mtpx.InProgress},
			{"/DCIM/b.jpg", 2, 1, 1, 50, file(500, 50), bulk(1500, 75), mtpx.InProgress},
			{"/DCIM/b.jpg", 2, 1, 1, 50, file(1000, 100), bulk(2000, 100), mtpx.InProgress},
			{"/DCIM/b.jpg", 2, 1, 2, 100, file(1000, 100), bulk(2000, 100), mtpx.Completed},
		})
	})

	t.Run("without preprocessing", func(t *testing.T) {
		r := prepare(device, t.TempDir(), false, "/DCIM")
		succeed(t, r)

		equal(t, "preprocessed", r.preprocessed, []string(nil))
		if len(r.progresses) != 5 {
			t.Fatalf("got %d progresses, want 5", len(r.progresses))
		}
		equal(t, "last progress", r.progresses[4], progress{
			"/DCIM/b.jpg", 0, 0, 2, 0,
			mtpx.TransferSizeInfo{Total: 1000, Sent: 1000, Progress: 100},
			mtpx.TransferSizeInfo{Sent: 2000},
			mtpx.Completed,
		})
	})
}
