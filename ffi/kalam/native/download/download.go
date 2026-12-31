// Package download copies files of an MTP device to the disk, and tells which
// ones are missing or incomplete.
package download

import (
	"fmt"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"io"
	"os"
	"path"
)

// device is the part of [mtp.Device] which a download needs.
type device interface {
	GetDeviceInfo(info *mtp.DeviceInfo) error
	GetObjectHandles(storageId, formatCode, parentId uint32, handles *mtp.Uint32Array) error
	GetObjectInfo(objectId uint32, info *mtp.ObjectInfo) error
	GetObjectPropValue(objectId uint32, propCode uint16, value interface{}) error
	GetObject(objectId uint32, w io.Writer, progressCb mtp.ProgressFunc) error
}

// Options of a download. The callbacks are the ones of go-mtpx.
type Options struct {
	StorageId   uint32
	Sources     []string
	Destination string

	// whether the files are counted before the first one is copied
	PreprocessFiles bool

	OnPreprocess mtpx.MtpPreprocessCb
	OnProgress   mtpx.ProgressCb
}

// Issue is a file or a folder which was not copied, or is to be checked.
type Issue struct {
	Path   string
	Reason string

	// whether the file was copied, although its size is not the expected one
	IsCopied bool
}

// Result of a download which reached its end.
type Result struct {
	FilesCopied int64
	Issues      []Issue
}

// Files copies the sources, their content included, to the destination. An
// error is returned when the download stopped before its end.
func Files(dev *mtp.Device, options Options) (Result, error) {
	return newDownloader(dev, func(fullPath string) (*mtpx.FileInfo, error) {
		return mtpx.GetObjectFromPath(dev, options.StorageId, fullPath)
	}, options).run()
}

type downloader struct {
	Options
	device device
	find   func(fullPath string) (*mtpx.FileInfo, error)

	// replaced by the tests
	createFile func(folder string) (localFile, error)
	freeSpace  func(folder string) (size int64, isKnown bool)

	result   Result
	progress *progressReport

	// local folders which could not be created: their content is not copied
	missingFolders map[string]bool

	// files which were copied, and are not replaced by another one
	copiedFiles map[fileId]bool
}

func newDownloader(dev device, find func(string) (*mtpx.FileInfo, error), options Options) *downloader {
	options.Destination = absolutePath(options.Destination)

	return &downloader{
		Options:  options,
		device:   dev,
		find:     find,
		progress: newProgressReport(options.OnProgress),

		createFile: createTemporaryFile,
		freeSpace:  freeSpace,

		missingFolders: map[string]bool{},
		copiedFiles:    map[fileId]bool{},
	}
}

func (d *downloader) run() (Result, error) {
	if err := os.MkdirAll(d.Destination, newDirectoryMode); err != nil {
		return d.result, newLocalStop(err)
	}

	if err := d.copySources(); err != nil {
		return d.result, err
	}

	return d.result, d.progress.complete()
}

func (d *downloader) copySources() error {
	if !d.PreprocessFiles {
		return d.walkSources(d.copy)
	}

	var items []item
	err := d.walkSources(func(i item) error {
		items = append(items, i)

		return d.count(i)
	})
	if err != nil {
		return err
	}

	for _, i := range items {
		if err := d.copy(i); err != nil {
			return err
		}
	}

	return nil
}

// count adds an item to the totals of the progress
func (d *downloader) count(i item) error {
	if i.IsDir {
		if !i.isSource {
			d.progress.info.TotalDirectories++
		}

		return nil
	}

	d.progress.info.TotalFiles++
	d.progress.info.BulkFileSize.Total += i.Size

	return d.OnPreprocess(i.FileInfo, nil)
}

func (d *downloader) copy(i item) error {
	if d.missingFolders[path.Dir(i.target)] {
		d.missingFolders[i.target] = i.IsDir

		return nil
	}

	if i.IsDir {
		if err := makeDirectory(i); err != nil {
			d.missingFolders[i.target] = true

			return d.localFailure(i.FullPath, path.Dir(i.target), err)
		}

		return nil
	}

	return d.copyFile(i)
}

// copyFile replaces a local file once the new one is complete.
func (d *downloader) copyFile(i item) error {
	target, err := findTarget(i.target)
	if err != nil {
		return d.localFailure(i.FullPath, "", err)
	}

	if target.old != nil && d.copiedFiles[idOf(target.old)] {
		d.addIssue(i.FullPath, "another copied item has the same name on the computer")

		return nil
	}

	if free, isKnown := d.freeSpace(target.folder); isKnown && i.isSizeKnown && i.Size > free {
		return newLocalStop(errDiskFull)
	}

	f, err := d.createFile(target.folder)
	if err != nil {
		return d.localFailure(i.FullPath, target.folder, err)
	}
	// they do nothing once the file is closed, then renamed
	defer os.Remove(f.Name())
	defer f.Close()

	if err := keepRights(f.Name(), target); err != nil {
		return d.localFailure(i.FullPath, "", err)
	}

	w := &absorber{file: f}
	readErr := d.receive(i, w)

	if w.err != nil {
		stop := d.localFailure(i.FullPath, "", w.err)
		if stop == nil && readErr != nil {
			stop = d.deviceStop(readErr)
		}

		return stop
	}
	if readErr != nil {
		return d.deviceFailure(i.FullPath, readErr)
	}

	issue, err := d.compareSize(i, w.received)
	if err != nil {
		return err
	}
	if issue != nil && !issue.IsCopied {
		d.result.Issues = append(d.result.Issues, *issue)

		return nil
	}

	if err := finishFile(f, i, target); err != nil {
		return d.localFailure(i.FullPath, "", err)
	}

	if fi, err := os.Lstat(target.name); err == nil {
		d.copiedFiles[idOf(fi)] = true
	}

	if issue != nil {
		d.result.Issues = append(d.result.Issues, *issue)
	}
	d.result.FilesCopied++

	return d.progress.endFile(d.result.FilesCopied)
}

func finishFile(f localFile, i item, target localTarget) error {
	if err := f.Close(); err != nil {
		return err
	}

	if err := restoreDate(f.Name(), i.ModTime); err != nil {
		return err
	}

	return os.Rename(f.Name(), target.name)
}

// compareSize is the issue of a file which does not have its announced size.
// The size is read again when some data are missing, as the file may have
// changed since the folder was listed.
func (d *downloader) compareSize(i item, received int64) (*Issue, error) {
	if !i.isSizeKnown || received == i.Size {
		return nil, nil
	}

	expected := i.Size
	if received < expected {
		_, size, isKnown, err := d.readInfo(i.ObjectId)
		if err != nil {
			if stop := d.deviceStop(err); stop != nil {
				return nil, stop
			}
		} else if isKnown {
			expected = size
		}
	}

	switch {
	case received < expected:
		return &Issue{
			Path:   i.FullPath,
			Reason: fmt.Sprintf("incomplete: %d of %d bytes received", received, expected),
		}, nil

	case received > expected:
		return &Issue{
			Path:     i.FullPath,
			Reason:   fmt.Sprintf("to be checked: %d bytes received instead of %d", received, expected),
			IsCopied: true,
		}, nil
	}

	return nil, nil
}

// receive reads a file until its end, even when the app refuses its progress:
// the data which are left would break the session.
func (d *downloader) receive(i item, w io.Writer) error {
	d.progress.startFile(i.FileInfo)

	return d.device.GetObject(i.ObjectId, w, func(sent int64) error {
		d.progress.send(sent)

		return nil
	})
}
