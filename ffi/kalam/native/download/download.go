// Package download copies files of an MTP device to the disk, and tells which
// ones are missing or incomplete.
package download

import (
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

	result   Result
	progress *progressReport

	// local folders which could not be created: their content is not copied
	missingFolders map[string]bool
}

func newDownloader(dev device, find func(string) (*mtpx.FileInfo, error), options Options) *downloader {
	options.Destination = absolutePath(options.Destination)

	return &downloader{
		Options:  options,
		device:   dev,
		find:     find,
		progress: newProgressReport(options.OnProgress),

		missingFolders: map[string]bool{},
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

func (d *downloader) copyFile(i item) error {
	f, err := os.Create(i.target)
	if err != nil {
		return d.localFailure(i.FullPath, path.Dir(i.target), err)
	}
	defer f.Close()

	if err := d.receive(i, f); err != nil {
		_ = os.Remove(i.target)

		return d.deviceFailure(i.FullPath, err)
	}

	if err := restoreDate(i.target, i.ModTime); err != nil {
		return d.localFailure(i.FullPath, "", err)
	}

	d.result.FilesCopied++

	return d.progress.endFile(d.result.FilesCopied)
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
