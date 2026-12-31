package download

import (
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"github.com/ganeshrvel/go-mtpx"
	"path"
)

// sourceError tells why the device has no item for a path, although it answers.
type sourceError string

func (e sourceError) Error() string { return string(e) }

const (
	errNotFound         = sourceError("not found on the device")
	errMaybeUnreadable  = sourceError("not found on the device, where some names are unreadable")
	errSeveralSameNames = sourceError("several items of the device have the same name")
)

// sourceFolder has the items of a folder which holds some sources, by name.
type sourceFolder struct {
	objectIds map[string][]uint32

	// whether some of the items are left out
	hasUnreadableNames bool

	// why the folder cannot be read
	err error
}

// findSource searches the exact path: some devices distinguish the case.
func (d *downloader) findSource(source string) (item, error) {
	if source == "/" {
		return item{
			FileInfo:    &mtpx.FileInfo{IsDir: true, FullPath: source, ObjectId: mtpx.ParentObjectId},
			target:      d.Destination,
			isSizeKnown: true,
			isSource:    true,
		}, nil
	}

	objectIds, err := d.findObjects(source)
	if err != nil {
		return item{}, err
	}
	if len(objectIds) > 1 {
		return item{}, errSeveralSameNames
	}

	folder, name := path.Split(source)
	i, err := d.readItem(path.Clean(folder), objectIds[0])
	if err != nil {
		return item{}, err
	}

	i.target = path.Join(d.Destination, name)
	i.isSource = true

	return i, nil
}

// findObjects has at least one item, unless there is an error
func (d *downloader) findObjects(fullPath string) ([]uint32, error) {
	folder := d.sourceFolder(path.Dir(fullPath))
	if folder.err != nil {
		return nil, folder.err
	}

	objectIds := folder.objectIds[path.Base(fullPath)]
	if len(objectIds) > 0 {
		return objectIds, nil
	}

	if folder.hasUnreadableNames {
		return nil, errMaybeUnreadable
	}

	return nil, errNotFound
}

// findFolder is the first folder of the name, whose content the app lists.
func (d *downloader) findFolder(fullPath string) (uint32, error) {
	if fullPath == "/" {
		return mtpx.ParentObjectId, nil
	}

	objectIds, err := d.findObjects(fullPath)
	if err != nil {
		return 0, err
	}

	for _, objectId := range objectIds {
		info, _, _, err := d.readInfo(objectId)
		if err != nil {
			return 0, err
		}
		if isFolder(info) {
			return objectId, nil
		}
	}

	return 0, errNotFound
}

// sourceFolder reads a folder once, as most of the sources share the same one.
func (d *downloader) sourceFolder(fullPath string) *sourceFolder {
	if folder, isRead := d.sourceFolders[fullPath]; isRead {
		return folder
	}

	folder := &sourceFolder{objectIds: map[string][]uint32{}}
	folder.err = d.readSourceFolder(fullPath, folder)
	d.sourceFolders[fullPath] = folder

	return folder
}

func (d *downloader) readSourceFolder(fullPath string, folder *sourceFolder) error {
	folderId, err := d.findFolder(fullPath)
	if err != nil {
		return err
	}

	handles := mtp.Uint32Array{}
	if err := d.device.GetObjectHandles(d.StorageId, mtp.GOH_ALL_ASSOCS, folderId, &handles); err != nil {
		return err
	}

	for _, objectId := range handles.Values {
		name, err := d.readName(objectId)
		if err != nil {
			if stop := d.deviceStop(err); stop != nil {
				return stop
			}
			folder.hasUnreadableNames = true

			continue
		}

		folder.objectIds[name] = append(folder.objectIds[name], objectId)
	}

	return nil
}

// readName reads the name alone, or else with the rest of the information
func (d *downloader) readName(objectId uint32) (string, error) {
	name := mtp.StringValue{}
	err := d.device.GetObjectPropValue(objectId, mtp.OPC_ObjectFileName, &name)
	if err == nil {
		return name.Value, nil
	}

	if stop := d.deviceStop(err); stop != nil {
		return "", stop
	}

	info := mtp.ObjectInfo{}
	if err := d.device.GetObjectInfo(objectId, &info); err != nil {
		return "", err
	}

	return info.Filename, nil
}
