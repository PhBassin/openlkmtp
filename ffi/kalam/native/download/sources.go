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

	objectId, err := d.findObject(source)
	if err != nil {
		return item{}, err
	}

	folder, name := path.Split(source)
	i, err := d.readItem(path.Clean(folder), objectId)
	if err != nil {
		return item{}, err
	}

	i.target = path.Join(d.Destination, name)
	i.isSource = true

	return i, nil
}

func (d *downloader) findObject(fullPath string) (uint32, error) {
	if fullPath == "/" {
		return mtpx.ParentObjectId, nil
	}

	name := path.Base(fullPath)
	folder := d.sourceFolder(path.Dir(fullPath))
	if folder.err != nil {
		return 0, folder.err
	}

	switch objectIds := folder.objectIds[name]; {
	case len(objectIds) == 1:
		return objectIds[0], nil
	case len(objectIds) > 1:
		return 0, errSeveralSameNames
	case folder.hasUnreadableNames:
		return 0, errMaybeUnreadable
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
	folderId, err := d.findObject(fullPath)
	if err != nil {
		return err
	}

	if folderId != mtpx.ParentObjectId {
		info, _, _, err := d.readInfo(folderId)
		if err != nil {
			return err
		}
		if !isFolder(info) {
			return errNotFound
		}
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
