package download

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNeverWritesOutsideOfTheDestination(t *testing.T) {
	for _, name := range []string{"", ".", "..", "../out.txt", "/out.txt", "sub/in.txt", "a\x00b"} {
		for kind, unsafe := range map[string]*fakeObject{
			"file": file(name, "x"), "folder": dir(name, file("out.txt", "x")),
		} {
			unsafe := unsafe
			t.Run(kind+" "+name, func(t *testing.T) {
				forBoth(t, func(t *testing.T, isPreprocessed bool) {
					root := t.TempDir()
					device := newFakeDevice(dir("DCIM", unsafe, file("a.jpg", "a")))

					result := succeed(t, prepare(device, root+"/destination", isPreprocessed, "/DCIM"))

					equal(t, "issues", issues(result), []string{"/DCIM/" + name})
					equal(t, "files", files(t, root), map[string]string{
						"destination/": "", "destination/DCIM/": "", "destination/DCIM/a.jpg": "a",
					})
				})
			})
		}
	}
}

// whether the disk of the tests holds `a` and `A` for the same file
func ignoresCase(t *testing.T) bool {
	folder := t.TempDir()
	write(t, folder+"/a", "")
	_, err := os.Stat(folder + "/A")

	return err == nil
}

func TestDoesNotReplaceAFileOfTheSameDownload(t *testing.T) {
	accent, combined := "\u00e9.jpg", "e\u0301.jpg"

	for title, names := range map[string][2]string{
		"same name": {"a.jpg", "a.jpg"}, "other case": {"a.jpg", "A.jpg"}, "other accent": {accent, combined},
	} {
		names := names
		t.Run(title, func(t *testing.T) {
			if names[0] != names[1] && !ignoresCase(t) {
				t.Skip("the disk distinguishes them")
			}

			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				device := newFakeDevice(dir("DCIM", file(names[0], "first"), file(names[1], "second")))
				destination := t.TempDir()
				write(t, filepath.Join(destination, "DCIM", names[0]), "old")

				result := succeed(t, prepare(device, destination, isPreprocessed, "/DCIM"))

				equal(t, "issues", issues(result), []string{"/DCIM/" + names[1]})
				equal(t, "copied", result.FilesCopied, int64(1))
				equal(t, "files", files(t, destination), map[string]string{"DCIM/": "", "DCIM/" + names[0]: "first"})
			})
		})
	}
}

func TestDoesNotReplaceAFileOfTheSameDownloadThroughALink(t *testing.T) {
	destination := t.TempDir()
	if err := os.Symlink("a.txt", destination+"/b.txt"); err != nil {
		t.Fatal(err)
	}
	device := newFakeDevice(file("a.txt", "first"), file("b.txt", "second"))

	result := succeed(t, prepare(device, destination, false, "/a.txt", "/b.txt"))

	equal(t, "issues", issues(result), []string{"/b.txt"})
	equal(t, "files", files(t, destination), map[string]string{"a.txt": "first", "b.txt": "first"})
}

// they were the same file before the first one was replaced
func TestReplacesBothNamesOfAHardLink(t *testing.T) {
	destination := t.TempDir()
	write(t, destination+"/a.txt", "old")
	if err := os.Link(destination+"/a.txt", destination+"/b.txt"); err != nil {
		t.Fatal(err)
	}
	device := newFakeDevice(file("a.txt", "first"), file("b.txt", "second"))

	result := succeed(t, prepare(device, destination, false, "/a.txt", "/b.txt"))

	equal(t, "issues", issues(result), []string{})
	equal(t, "files", files(t, destination), map[string]string{"a.txt": "first", "b.txt": "second"})
}

func TestMergesTwoFoldersOfTheSameName(t *testing.T) {
	if !ignoresCase(t) {
		t.Skip("the disk distinguishes them")
	}
	device := newFakeDevice(dir("DCIM", dir("camera", file("a.jpg", "a")), dir("Camera", file("b.jpg", "b"))))
	destination := t.TempDir()

	result := succeed(t, prepare(device, destination, false, "/DCIM"))

	equal(t, "issues", issues(result), []string{})
	equal(t, "files", files(t, destination), map[string]string{
		"DCIM/": "", "DCIM/camera/": "", "DCIM/camera/a.jpg": "a", "DCIM/camera/b.jpg": "b",
	})
}
