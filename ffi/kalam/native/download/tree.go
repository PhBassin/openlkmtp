package download

import (
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"math"
	"path"
)

const (
	// written by macOS on the devices, and never copied
	systemFileName = ".DS_Store"

	// [mtp.ObjectInfo.CompressedSize] of the files whose size does not fit in it
	sizeInProperty = math.MaxUint32
)

// item is a file or a folder of the device, and where it is copied.
type item struct {
	*mtpx.FileInfo
	target string

	// whether it was selected, rather than found in a selected folder
	isSource bool
}

type visitItem func(i item) error

func absolutePath(p string) string {
	return path.Clean("/" + p)
}

// walkSources visits the sources and their content, a folder before its content
func (d *downloader) walkSources(visit visitItem) error {
	for _, source := range d.Sources {
		if err := d.walkSource(absolutePath(source), visit); err != nil {
			return err
		}
	}

	return nil
}

func (d *downloader) walkSource(source string, visit visitItem) error {
	fi, err := d.find(source)
	if err != nil {
		return err
	}

	i := item{FileInfo: fi, target: path.Join(d.Destination, path.Base(source)), isSource: true}

	// the root has no name of its own
	if source == "/" {
		i.target = d.Destination
	}

	return d.walk(i, visit)
}

func (d *downloader) walk(i item, visit visitItem) error {
	if err := visit(i); err != nil || !i.IsDir {
		return err
	}

	handles := mtp.Uint32Array{}
	if err := d.device.GetObjectHandles(d.StorageId, mtp.GOH_ALL_ASSOCS, i.ObjectId, &handles); err != nil {
		return err
	}

	for _, objectId := range handles.Values {
		child, err := d.child(i, objectId)
		if err != nil {
			return err
		}

		if child.Name == systemFileName {
			continue
		}

		if err := d.walk(child, visit); err != nil {
			return err
		}
	}

	return nil
}

func (d *downloader) child(parent item, objectId uint32) (item, error) {
	info := mtp.ObjectInfo{}
	if err := d.device.GetObjectInfo(objectId, &info); err != nil {
		return item{}, err
	}

	fi := &mtpx.FileInfo{
		IsDir:      info.ObjectFormat == mtp.OFC_Association,
		ModTime:    info.ModificationDate,
		Name:       info.Filename,
		FullPath:   path.Join(parent.FullPath, info.Filename),
		ParentPath: parent.FullPath,
		ParentId:   info.ParentObject,
		ObjectId:   objectId,
		Info:       &info,
	}
	if !fi.IsDir {
		fi.Size = int64(info.CompressedSize)
	}

	return item{FileInfo: fi, target: path.Join(parent.target, info.Filename)}, nil
}
