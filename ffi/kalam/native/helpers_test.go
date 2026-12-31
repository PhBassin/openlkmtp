package main

import (
	"errors"
	"github.com/ganeshrvel/go-mtpfs/mtp"
	"kalam/download"
	"testing"
)

// no device is reached: this one was never opened
func TestDownloadsWithItsOwnErrors(t *testing.T) {
	container = deviceContainer{dev: &mtp.Device{}}
	defer func() { container = deviceContainer{} }()

	_, err := _downloadFiles(65537, []string{"/DCIM"}, t.TempDir(), false, nil, nil)

	var stop *download.StopError
	if !errors.As(err, &stop) || stop.Reason != download.DeviceLost {
		t.Errorf("got %T %v, want a lost device", err, err)
	}
}

func TestDoesNotDownloadWithoutADevice(t *testing.T) {
	_, err := _downloadFiles(65537, []string{"/DCIM"}, t.TempDir(), false, nil, nil)

	if err == nil || err.Error() != "ErrorMtpDetectFailed" {
		t.Errorf("got %v", err)
	}
}
