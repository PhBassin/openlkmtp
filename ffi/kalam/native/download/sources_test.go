package download

import (
	"fmt"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"strings"
	"testing"
)

// manyFiles are the files of a folder, and their paths
func manyFiles(count int) (children []*fakeObject, sources []string) {
	for i := 0; i < count; i++ {
		name := fmt.Sprintf("%d.jpg", i)
		children = append(children, file(name, name))
		sources = append(sources, "/DCIM/Camera/"+name)
	}

	return children, sources
}

func TestReadsTheNamesOfAFolderOnce(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		children, sources := manyFiles(300)
		device := newFakeDevice(dir("DCIM", dir("Camera", children...)))

		result := succeed(t, prepare(device, t.TempDir(), isPreprocessed, sources...))

		equal(t, "result", result, Result{FilesCopied: 300})
		equal(t, "names", device.namesRead, 302)
		equal(t, "folders", device.foldersRead, 3)
	})
}

func TestStopsWhenTheDeviceIsLostAtTheSearchOfASource(t *testing.T) {
	const sessionClosed, storageRemoved = mtp.RCError(mtp.RC_SessionNotOpen), mtp.RCError(mtp.RC_StoreNotAvailable)

	for _, c := range []struct {
		err    error
		reason StopReason
	}{
		{sessionClosed, DeviceLost}, {storageRemoved, StorageLost}, {errUnplug, DeviceLost},
	} {
		for place, setError := range map[string]func(camera, first *fakeObject){
			"folder": func(camera, _ *fakeObject) { camera.childrenErr = c.err },
			"name":   func(_, first *fakeObject) { first.nameErr = c.err },
			"file":   func(_, first *fakeObject) { first.infoErr = c.err },
		} {
			c, setError := c, setError
			t.Run(place+" "+c.err.Error(), func(t *testing.T) {
				forBoth(t, func(t *testing.T, isPreprocessed bool) {
					children, sources := manyFiles(300)
					camera := dir("Camera", children...)
					setError(camera, children[0])
					camera.isUnplugged, children[0].isUnplugged = c.err == errUnplug, c.err == errUnplug
					device := newFakeDevice(dir("DCIM", camera))

					result, err := prepare(device, t.TempDir(), isPreprocessed, sources...).run()

					equal(t, "reason", stopReason(err), c.reason)
					if err != nil && err.Error() != c.err.Error() {
						t.Errorf("got the message %q, want the first error %q", err, c.err)
					}
					equal(t, "number of issues", len(result.Issues), 0)
					equal(t, "read files", device.reads, []string(nil))
				})
			})
		}
	}
}

func TestCopiesTheSourcesAfterAnUnreadableNeighbour(t *testing.T) {
	forBoth(t, func(t *testing.T, isPreprocessed bool) {
		neighbour := with(file("b.txt", "b"), unreadable)
		neighbour.nameErr = errRefused
		device := newFakeDevice(file("a.txt", "a"), neighbour, dir("DCIM", file("c.txt", "c")))
		destination := t.TempDir()

		result := succeed(t, prepare(device, destination, isPreprocessed, "/a.txt", "/b.txt", "/DCIM/c.txt"))

		equal(t, "files", files(t, destination), map[string]string{"a.txt": "a", "c.txt": "c"})
		equal(t, "issues", issues(result), []string{"/b.txt"})
		if len(result.Issues) > 0 && !strings.Contains(result.Issues[0].Reason, "names are unreadable") {
			t.Errorf("got the reason %q", result.Issues[0].Reason)
		}
	})
}

// its name is then read with the rest of its information
func TestCopiesASourceWhoseNameIsNotAProperty(t *testing.T) {
	source := with(file("a.txt", "a"), func(o *fakeObject) { o.nameErr = errRefused })
	destination := t.TempDir()

	result := succeed(t, prepare(newFakeDevice(source), destination, false, "/a.txt"))

	equal(t, "result", result, Result{FilesCopied: 1})
	equal(t, "files", files(t, destination), map[string]string{"a.txt": "a"})
}

func TestCopiesTheSourceOfTheExactName(t *testing.T) {
	device := newFakeDevice(dir("dcim", file("a.txt", "0")), dir("DCIM", file("a.txt", "lower"), file("A.txt", "upper")))
	destination := t.TempDir()

	result := succeed(t, prepare(device, destination, false, "/DCIM/A.txt"))

	equal(t, "result", result, Result{FilesCopied: 1})
	equal(t, "files", files(t, destination), map[string]string{"A.txt": "upper"})
}

// go-mtpfs reads two emoji as the same characters
func TestListsASourceWhoseNameIsTheOneOfSeveralItems(t *testing.T) {
	const name = "\ufffd\ufffd.jpg"
	device := newFakeDevice(file(name, "first"), file(name, "second"), file("a.jpg", "a"))
	destination := t.TempDir()

	result := succeed(t, prepare(device, destination, false, "/"+name, "/a.jpg"))

	equal(t, "issues", issues(result), []string{"/" + name})
	equal(t, "files", files(t, destination), map[string]string{"a.jpg": "a"})
}

func TestListsTheSourcesOfAFolderWhichIsUnreadableOrIsAFile(t *testing.T) {
	folder := with(dir("DCIM", file("a.txt", "a")), func(o *fakeObject) { o.childrenErr = errRefused })
	device := newFakeDevice(folder, file("file", "x"), file("b.txt", "b"))

	result := succeed(t, prepare(device, t.TempDir(), false, "/DCIM/a.txt", "/DCIM/z.txt", "/file/a.txt", "/b.txt"))

	equal(t, "issues", issues(result), []string{"/DCIM/a.txt", "/DCIM/z.txt", "/file/a.txt"})
	equal(t, "copied", result.FilesCopied, int64(1))
	equal(t, "folders", device.foldersRead, 2)
}

func TestCopiesASourceWhoseSizeIsUnknown(t *testing.T) {
	source := with(file("a.txt", "a"), func(o *fakeObject) { o.size = func() uint32 { return 0xffffffff } })
	destination := t.TempDir()

	result := succeed(t, prepare(newFakeDevice(source), destination, false, "/a.txt"))

	equal(t, "result", result, Result{FilesCopied: 1})
	equal(t, "files", files(t, destination), map[string]string{"a.txt": "a"})
}

// the app lists the content of the first folder of the name, whatever its place
func TestCopiesTheSourcesOfTheFirstFolderOfTheName(t *testing.T) {
	const name = "\ufffd\ufffd"
	shown, other := dir(name, file("a.jpg", "shown")), dir(name, file("a.jpg", "other"), file("b.jpg", "other"))

	for title, siblings := range map[string][]*fakeObject{
		"two folders":         {shown, other},
		"a file and a folder": {file(name, "x"), shown},
	} {
		siblings := siblings
		t.Run(title, func(t *testing.T) {
			forBoth(t, func(t *testing.T, isPreprocessed bool) {
				device := newFakeDevice(dir("DCIM", siblings...))
				destination := t.TempDir()
				folder := "/DCIM/" + name

				result := succeed(t, prepare(device, destination, isPreprocessed, folder+"/a.jpg", folder+"/b.jpg"))

				equal(t, "issues", issues(result), []string{folder + "/b.jpg"})
				equal(t, "files", files(t, destination), map[string]string{"a.jpg": "shown"})
			})
		})
	}
}
