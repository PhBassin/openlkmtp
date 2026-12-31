package send_to_js

import (
	"errors"
	"kalam/download"
	"strings"
	"syscall"
	"testing"
)

func TestSendsTheIssuesOfADownload(t *testing.T) {
	result := download.Result{FilesCopied: 12, Issues: []download.Issue{
		{Path: "/DCIM/été.jpg", Reason: "unreadable"},
		{Path: "/DCIM/b.jpg", Reason: "to be checked", IsCopied: true},
		{Path: "/DCIM", Reason: "unreadable", IsNameless: true},
	}}

	got := toJson(newDownloadResult(result))
	want := `{"errorType":"ErrorFilesIncomplete",` +
		`"error":"incomplete download: 12 copied, 2 not copied, 1 to be checked",` +
		`"data":{"filesCopied":12,"files":[` +
		`{"path":"/DCIM/été.jpg","reason":"unreadable","isCopied":false,"isNameless":false},` +
		`{"path":"/DCIM/b.jpg","reason":"to be checked","isCopied":true,"isNameless":false},` +
		`{"path":"/DCIM","reason":"unreadable","isCopied":false,"isNameless":true}]}}`

	if got != want {
		t.Errorf("\n got %s\nwant %s", got, want)
	}
}

func TestSendsADownloadWithoutAnIssueAsBefore(t *testing.T) {
	got := toJson(newDownloadResult(download.Result{FilesCopied: 12}))

	if want := `{"errorType":"","error":"","data":true}`; got != want {
		t.Errorf("\n got %s\nwant %s", got, want)
	}
}

func TestGivesAKnownTypeToTheErrorWhichStopsADownload(t *testing.T) {
	usb := errors.New("LIBUSB_ERROR_NO_DEVICE")

	for _, c := range []struct {
		reason download.StopReason
		err    error
		want   ErrorType
	}{
		{download.DeviceLost, usb, ErrorDeviceChanged},
		{download.DeviceLost, errors.New("mtp: cannot run operation, device is not open"), ErrorDeviceLocked},
		{download.StorageLost, errors.New("StoreNotAvailable"), ErrorNoStorage},
		{download.StorageLost, errors.New("InvalidStorageID"), ErrorNoStorage},
		{download.LocalPermission, syscall.EACCES, ErrorFilePermission},
		{download.LocalNotFound, syscall.ENOENT, ErrorInvalidPath},
		{download.LocalFull, syscall.ENOSPC, ErrorLocalStorageFull},
		{download.LocalFailure, syscall.EIO, ErrorLocalFileRead},
	} {
		errorType, message := processError(&download.StopError{Reason: c.reason, Err: c.err})

		if errorType != c.want || !strings.Contains(message, c.err.Error()) {
			t.Errorf("%s (%v): got %s, %q, want %s", c.reason, c.err, errorType, message, c.want)
		}
	}
}
