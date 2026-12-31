package download

import (
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"math"
	"path"
	"strings"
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

	// whether the device announced the size
	isSizeKnown bool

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
	if path.Base(source) == systemFileName {
		d.addIssue(source, "a system file, which is not copied")

		return nil
	}

	i, err := d.findSource(source)
	if err != nil {
		return d.deviceFailure(source, err)
	}

	return d.walk(i, visit)
}

func (d *downloader) walk(i item, visit visitItem) error {
	if err := visit(i); err != nil || !i.IsDir || d.missingFolders[i.target] {
		return err
	}

	handles := mtp.Uint32Array{}
	if err := d.device.GetObjectHandles(d.StorageId, mtp.GOH_ALL_ASSOCS, i.ObjectId, &handles); err != nil {
		return d.deviceFailure(i.FullPath, err)
	}

	for _, objectId := range handles.Values {
		child, err := d.child(i, objectId)
		if err != nil {
			if err := d.childFailure(i, objectId, err); err != nil {
				return err
			}

			continue
		}

		if child.Name == systemFileName {
			continue
		}

		if !isSafeName(child.Name) {
			d.addIssue(child.FullPath, "its name cannot be used on the computer")

			continue
		}

		if err := d.walk(child, visit); err != nil {
			return err
		}
	}

	return nil
}

func (d *downloader) child(parent item, objectId uint32) (item, error) {
	i, err := d.readItem(parent.FullPath, objectId)
	if err != nil {
		return item{}, err
	}

	i.target = path.Join(parent.target, i.Name)

	return i, nil
}

// readItem has no target yet
func (d *downloader) readItem(parentPath string, objectId uint32) (item, error) {
	info, size, isSizeKnown, err := d.readInfo(objectId)
	if err != nil {
		return item{}, err
	}

	return item{
		FileInfo: &mtpx.FileInfo{
			Size:       size,
			IsDir:      isFolder(info),
			ModTime:    info.ModificationDate,
			Name:       info.Filename,
			FullPath:   childPath(parentPath, info.Filename),
			ParentPath: parentPath,
			ParentId:   info.ParentObject,
			ObjectId:   objectId,
			Info:       info,
		},
		isSizeKnown: isSizeKnown,
	}, nil
}

func isFolder(info *mtp.ObjectInfo) bool {
	return info.ObjectFormat == mtp.OFC_Association
}

// readInfo also reads the size of a file, which is 0 when it is unknown.
func (d *downloader) readInfo(objectId uint32) (info *mtp.ObjectInfo, size int64, isSizeKnown bool, err error) {
	info = &mtp.ObjectInfo{}
	if err := d.device.GetObjectInfo(objectId, info); err != nil {
		return nil, 0, false, err
	}

	if isFolder(info) {
		return info, 0, true, nil
	}

	if info.CompressedSize != sizeInProperty {
		return info, int64(info.CompressedSize), true, nil
	}

	value := mtp.Uint64Value{}
	if err := d.device.GetObjectPropValue(objectId, mtp.OPC_ObjectSize, &value); err != nil {
		// not all of the devices have this property
		if stop := d.deviceStop(err); stop != nil {
			return nil, 0, false, stop
		}

		return info, 0, false, nil
	}

	if value.Value > math.MaxInt64 {
		return info, 0, false, nil
	}

	return info, int64(value.Value), true, nil
}

// isSafeName refuses the names which lead to another folder.
func isSafeName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.Contains(name, "/")
}

// childFailure lists an unreadable child by its name, or else in its folder.
func (d *downloader) childFailure(parent item, objectId uint32, err error) error {
	if stop := d.deviceStop(err); stop != nil {
		return stop
	}

	name := mtp.StringValue{}
	if nameErr := d.device.GetObjectPropValue(objectId, mtp.OPC_ObjectFileName, &name); nameErr != nil {
		if stop := d.deviceStop(nameErr); stop != nil {
			return stop
		}

		d.result.Issues = append(d.result.Issues, Issue{
			Path: parent.FullPath, Reason: unreadableReason(err), IsNameless: true,
		})

		return nil
	}

	d.addIssue(childPath(parent.FullPath, name.Value), unreadableReason(err))

	return nil
}

// childPath keeps the name as it is, whatever its characters
func childPath(parentPath, name string) string {
	return strings.TrimSuffix(parentPath, "/") + "/" + name
}
