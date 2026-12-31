package download

import (
	"errors"
	"fmt"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"os"
	"syscall"
)

// StopReason tells why a download stopped before its end.
type StopReason string

const (
	DeviceLost      StopReason = "DeviceLost"
	StorageLost     StopReason = "StorageLost"
	LocalPermission StopReason = "LocalPermission"
	LocalNotFound   StopReason = "LocalNotFound"
	LocalFull       StopReason = "LocalFull"
	LocalFailure    StopReason = "LocalFailure"
)

// StopError is an error after which no other file can be copied. Its message
// has no path, as it ends up in the reports of the app.
type StopError struct {
	Reason StopReason
	Err    error
}

func (e *StopError) Error() string { return e.Err.Error() }

func (e *StopError) Unwrap() error { return e.Err }

func (d *downloader) addIssue(fullPath, reason string) {
	d.result.Issues = append(d.result.Issues, Issue{Path: fullPath, Reason: reason})
}

// deviceFailure lists what the device could not read, or returns the error
// which stops the download.
func (d *downloader) deviceFailure(fullPath string, err error) error {
	if stop := d.deviceStop(err); stop != nil {
		return stop
	}

	d.addIssue(fullPath, unreadableReason(err))

	return nil
}

func unreadableReason(err error) string {
	var source sourceError
	if errors.As(err, &source) {
		return source.Error()
	}

	return fmt.Sprintf("unreadable on the device: %v", err)
}

// deviceStop is the error to return when the device cannot be read anymore.
func (d *downloader) deviceStop(err error) error {
	var stop *StopError
	if errors.As(err, &stop) {
		return stop
	}

	var source sourceError
	if errors.As(err, &source) {
		return nil
	}

	// an answer of the device
	var code mtp.RCError
	if errors.As(err, &code) {
		switch code {
		case mtp.RC_SessionNotOpen, mtp.RC_InvalidTransactionID:
			return &StopError{Reason: DeviceLost, Err: err}
		case mtp.RC_StoreNotAvailable, mtp.RC_InvalidStorageId:
			return &StopError{Reason: StorageLost, Err: err}
		}

		return nil
	}

	// go-mtpfs closes the device once it is lost, but not all of its errors tell
	// it: only the device knows whether it still answers
	if d.device.GetDeviceInfo(&mtp.DeviceInfo{}) != nil {
		return &StopError{Reason: DeviceLost, Err: err}
	}

	return nil
}

// localFailure lists what could not be written, or returns the error which
// stops the download. The folder is the one which refused a new item, if any.
func (d *downloader) localFailure(fullPath, folder string, err error) error {
	if stop := d.localStop(folder, err); stop != nil {
		return stop
	}

	d.addIssue(fullPath, fmt.Sprintf("not written: %v", withoutPath(err)))

	return nil
}

// localStop is the error to return when nothing else can be written.
func (d *downloader) localStop(folder string, err error) error {
	for _, code := range []error{
		syscall.ENOSPC, syscall.EDQUOT, syscall.EROFS, syscall.EIO, syscall.ENXIO, syscall.ENODEV,
	} {
		if errors.Is(err, code) {
			return newLocalStop(err)
		}
	}

	if _, statErr := os.Stat(d.Destination); statErr != nil {
		return newLocalStop(statErr)
	}

	if folder == d.Destination && errors.Is(err, os.ErrPermission) {
		return newLocalStop(err)
	}

	return nil
}

func newLocalStop(err error) error {
	reason := LocalFailure

	if errors.Is(err, syscall.ENOSPC) || errors.Is(err, syscall.EDQUOT) {
		reason = LocalFull
	} else if errors.Is(err, os.ErrPermission) {
		reason = LocalPermission
	} else if errors.Is(err, os.ErrNotExist) {
		reason = LocalNotFound
	}

	return &StopError{Reason: reason, Err: withoutPath(err)}
}

// withoutPath is the cause of an error of the disk
func withoutPath(err error) error {
	var pathErr *os.PathError
	if errors.As(err, &pathErr) {
		return pathErr.Err
	}

	var linkErr *os.LinkError
	if errors.As(err, &linkErr) {
		return linkErr.Err
	}

	return err
}
