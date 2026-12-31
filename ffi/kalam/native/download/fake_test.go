package download

import (
	"bytes"
	"errors"
	"fmt"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"io"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

const (
	storageId       = 65537
	firstPacketSize = 500
	chunkSize       = 0x4000
)

var (
	modTime     = time.Date(2020, 5, 17, 10, 30, 0, 0, time.UTC)
	errNotOpen  = errors.New("mtp: cannot run operation, device is not open")
	errUnplug   = mtp.SyncError("got type 0 () in response, want CONTAINER_RESPONSE.")
	errUnknown  = errors.New("EOF")
	errRefused  = mtp.RCError(mtp.RC_AccessDenied)
	bothOptions = map[string]bool{"with preprocessing": true, "without preprocessing": false}
)

// fakeObject is a file, or a folder when it has children.
type fakeObject struct {
	name     string
	content  string
	children []*fakeObject
	isDir    bool

	// size which the device announces, the one of the content by default
	size func() uint32
	// size as an object property, which is not supported by default
	sizeProp interface{}

	infoErr, childrenErr, readErr error
	// called before the object is read
	onRead func()
	// whether the device is lost at the first error
	isUnplugged bool
	// whether its name is unreadable too
	isNameless bool
}

func file(name, content string) *fakeObject {
	return &fakeObject{name: name, content: content}
}

func dir(name string, children ...*fakeObject) *fakeObject {
	return &fakeObject{name: name, children: children, isDir: true}
}

// fakeDevice behaves as go-mtpfs: it loses the errors of the writer, whose
// unread data then breaks the session, and closes itself when it is lost.
type fakeDevice struct {
	root    *fakeObject
	objects []*fakeObject
	isLost  bool
	reads   []string
}

func newFakeDevice(children ...*fakeObject) *fakeDevice {
	f := &fakeDevice{root: dir("", children...)}

	var add func(o *fakeObject)
	add = func(o *fakeObject) {
		f.objects = append(f.objects, o)
		for _, child := range o.children {
			add(child)
		}
	}
	add(f.root)

	return f
}

func (f *fakeDevice) id(o *fakeObject) uint32 {
	if o == f.root {
		return mtpx.ParentObjectId
	}

	for i, other := range f.objects {
		if o == other {
			return uint32(i)
		}
	}

	panic("unknown object")
}

func (f *fakeDevice) object(objectId uint32) *fakeObject {
	if objectId == mtpx.ParentObjectId {
		return f.root
	}

	return f.objects[objectId]
}

// answer is the error of an operation on an object, if any
func (f *fakeDevice) answer(o *fakeObject, err error) error {
	if f.isLost {
		return errNotOpen
	}

	if err != nil && o.isUnplugged {
		f.isLost = true
	}

	return err
}

func (f *fakeDevice) GetDeviceInfo(_ *mtp.DeviceInfo) error {
	if f.isLost {
		return errNotOpen
	}

	return nil
}

func (f *fakeDevice) GetObjectHandles(_, _, parentId uint32, handles *mtp.Uint32Array) error {
	parent := f.object(parentId)
	for _, child := range parent.children {
		handles.Values = append(handles.Values, f.id(child))
	}

	return f.answer(parent, parent.childrenErr)
}

func (f *fakeDevice) GetObjectInfo(objectId uint32, info *mtp.ObjectInfo) error {
	o := f.object(objectId)

	info.Filename = o.name
	info.ModificationDate = modTime
	info.CompressedSize = uint32(len(o.content))
	if o.size != nil {
		info.CompressedSize = o.size()
	}
	if o.isDir {
		info.ObjectFormat = mtp.OFC_Association
	}

	return f.answer(o, o.infoErr)
}

func (f *fakeDevice) GetObjectPropValue(objectId uint32, propCode uint16, value interface{}) error {
	o := f.object(objectId)

	switch v := value.(type) {
	case *mtp.StringValue:
		if propCode == mtp.OPC_ObjectFileName && !o.isNameless {
			v.Value = o.name

			return f.answer(o, nil)
		}

	case *mtp.Uint64Value:
		if size, ok := o.sizeProp.(uint64); ok && propCode == mtp.OPC_ObjectSize {
			v.Value = size

			return f.answer(o, nil)
		}
	}

	return f.answer(o, errRefused)
}

func (f *fakeDevice) GetObject(objectId uint32, w io.Writer, progressCb mtp.ProgressFunc) error {
	o := f.object(objectId)
	if f.isLost {
		return errNotOpen
	}

	f.reads = append(f.reads, o.name)
	if o.onRead != nil {
		o.onRead()
	}

	r := bytes.NewReader([]byte(o.content))
	first := make([]byte, firstPacketSize)
	n, _ := r.Read(first)
	_, _ = w.Write(first[:n])

	var sent int64
	chunk := make([]byte, chunkSize)
	for r.Len() > 0 {
		n, _ := r.Read(chunk)
		written, err := w.Write(chunk[:n])
		sent += int64(written)
		if err == nil {
			err = progressCb(sent)
		}
		if err != nil {
			f.isLost = true

			return errUnplug
		}
	}

	return f.answer(o, o.readErr)
}

// find has the errors of go-mtpx, whose cause cannot be read
func (f *fakeDevice) find(fullPath string) (*mtpx.FileInfo, error) {
	current := f.root

	for _, name := range strings.Split(strings.Trim(fullPath, "/"), "/") {
		var next *fakeObject
		for _, child := range current.children {
			if next == nil && strings.EqualFold(child.name, name) {
				next = child
			}
		}

		if name == "" {
			next = f.root
		}
		if next == nil {
			return nil, mtpx.InvalidPathError{}
		}
		current = next
	}

	info := mtp.ObjectInfo{}
	if err := f.GetObjectInfo(f.id(current), &info); err != nil {
		return nil, fmt.Errorf("wrapped: %v", err)
	}

	return &mtpx.FileInfo{
		Size:     int64(info.CompressedSize),
		IsDir:    current.isDir,
		ModTime:  modTime,
		Name:     current.name,
		FullPath: path.Clean("/" + fullPath),
		ObjectId: f.id(current),
		Info:     &info,
	}, nil
}

// progress is a copy of what the app receives
type progress struct {
	name                  string
	totalFiles, totalDirs int64
	filesSent             int64
	filesSentProgress     float32
	active, bulk          mtpx.TransferSizeInfo
	status                mtpx.TransferStatus
}

type run struct {
	*downloader
	preprocessed []string
	progresses   []progress
}

func prepare(f *fakeDevice, destination string, isPreprocessed bool, sources ...string) *run {
	r := &run{}
	r.downloader = newDownloader(f, f.find, Options{
		StorageId:       storageId,
		Sources:         sources,
		Destination:     destination,
		PreprocessFiles: isPreprocessed,
		OnPreprocess: func(fi *mtpx.FileInfo, err error) error {
			r.preprocessed = append(r.preprocessed, fi.FullPath)

			return err
		},
		OnProgress: func(p *mtpx.ProgressInfo, err error) error {
			r.progresses = append(r.progresses, progress{
				p.FileInfo.FullPath, p.TotalFiles, p.TotalDirectories, p.FilesSent,
				p.FilesSentProgress, *p.ActiveFileSize, *p.BulkFileSize, p.Status,
			})

			return err
		},
	})

	return r
}

// forBoth runs a test with and without the preprocessing of the files
func forBoth(t *testing.T, test func(t *testing.T, isPreprocessed bool)) {
	for name, isPreprocessed := range bothOptions {
		isPreprocessed := isPreprocessed
		t.Run(name, func(t *testing.T) { test(t, isPreprocessed) })
	}
}

func equal(t *testing.T, name string, got, want interface{}) {
	t.Helper()

	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s:\n got %+v\nwant %+v", name, got, want)
	}
}

// files is the content of a local folder: its files, and its folders with a
// final slash, hidden ones included
func files(t *testing.T, root string) map[string]string {
	t.Helper()

	found := map[string]string{}
	err := filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err != nil || p == root {
			return err
		}

		name := strings.TrimPrefix(p, root+"/")
		if fi.IsDir() {
			found[name+"/"] = ""

			return nil
		}

		content, err := os.ReadFile(p)
		found[name] = string(content)

		return err
	})
	if err != nil {
		t.Fatal(err)
	}

	return found
}

func write(t *testing.T, name, content string) {
	t.Helper()

	if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

// issues are the paths of a result, sorted
func issues(result Result) []string {
	paths := []string{}
	for _, issue := range result.Issues {
		if issue.Reason == "" {
			paths = append(paths, "no reason: "+issue.Path)

			continue
		}
		paths = append(paths, issue.Path)
	}
	sort.Strings(paths)

	return paths
}

func succeed(t *testing.T, r *run) Result {
	t.Helper()

	result, err := r.run()
	if err != nil {
		t.Fatalf("the download stopped: %v", err)
	}

	return result
}
