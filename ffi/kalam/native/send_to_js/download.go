package send_to_js

import (
	"fmt"
	"kalam/download"
)

// newDownloadResult is an error when some files are missing or to be checked.
// Their names are in the data only, as the message ends up in the reports.
func newDownloadResult(result download.Result) interface{} {
	if len(result.Issues) < 1 {
		return UploadFilesDoneResult{Data: true}
	}

	data := IncompleteDownload{FilesCopied: result.FilesCopied}
	toCheck := 0

	for _, issue := range result.Issues {
		if issue.IsCopied {
			toCheck++
		}

		data.Files = append(data.Files, DownloadIssue{
			FullPath:   issue.Path,
			Reason:     issue.Reason,
			IsCopied:   issue.IsCopied,
			IsNameless: issue.IsNameless,
		})
	}

	return ErrorResult{
		ErrorType: ErrorFilesIncomplete,
		Error: fmt.Sprintf("incomplete download: %d copied, %d not copied, %d to be checked",
			result.FilesCopied, len(result.Issues)-toCheck, toCheck),
		Data: data,
	}
}

var stopErrorTypes = map[download.StopReason]ErrorType{
	download.DeviceLost:      ErrorDeviceChanged,
	download.StorageLost:     ErrorNoStorage,
	download.LocalPermission: ErrorFilePermission,
	download.LocalNotFound:   ErrorInvalidPath,
	download.LocalFull:       ErrorLocalStorageFull,
	download.LocalFailure:    ErrorLocalFileRead,
}
