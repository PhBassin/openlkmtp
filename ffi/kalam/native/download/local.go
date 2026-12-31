package download

import (
	"os"
	"time"
)

const newDirectoryMode = 0755

// makeDirectory creates a folder, or keeps the content of the existing one. A
// selected folder keeps its own date, as go-mtpx does.
func makeDirectory(i item) error {
	if err := os.Mkdir(i.target, newDirectoryMode); err != nil {
		if fi, statErr := os.Stat(i.target); statErr != nil || !fi.IsDir() {
			return err
		}
	}

	if i.isSource {
		return nil
	}

	return restoreDate(i.target, i.ModTime)
}

func restoreDate(name string, modTime time.Time) error {
	return os.Chtimes(name, time.Now(), modTime)
}
