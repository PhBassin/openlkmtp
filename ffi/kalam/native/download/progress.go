package download

import (
	"github.com/ganeshrvel/go-mtpx"
	"math"
	"time"
)

// progressReport keeps the progress of a download, which the app displays.
type progressReport struct {
	info   *mtpx.ProgressInfo
	report mtpx.ProgressCb

	// first error of the app
	err error
}

func newProgressReport(report mtpx.ProgressCb) *progressReport {
	now := time.Now()

	return &progressReport{
		report: report,
		info: &mtpx.ProgressInfo{
			FileInfo:       &mtpx.FileInfo{},
			StartTime:      now,
			LatestSentTime: now,
			ActiveFileSize: &mtpx.TransferSizeInfo{},
			BulkFileSize:   &mtpx.TransferSizeInfo{},
			Status:         mtpx.InProgress,
		},
	}
}

func (p *progressReport) startFile(fi *mtpx.FileInfo) {
	p.info.FileInfo = fi
	p.info.LatestSentTime = time.Now()
	*p.info.ActiveFileSize = mtpx.TransferSizeInfo{Total: fi.Size}
}

// send reports how much of the active file was received
func (p *progressReport) send(sent int64) {
	active, bulk := p.info.ActiveFileSize, p.info.BulkFileSize
	received := sent - active.Sent

	active.Sent = sent
	active.Progress = percent(active.Sent, active.Total)
	bulk.Sent += received
	bulk.Progress = percent(bulk.Sent, bulk.Total)
	p.info.Speed = megabytesPerSecond(received, time.Since(p.info.LatestSentTime))

	p.notify()
	p.info.LatestSentTime = time.Now()
}

func (p *progressReport) notify() {
	if p.err == nil {
		p.err = p.report(p.info, nil)
	}
}

// endFile reports the end of the active file: go-mtpfs does not count the first
// packet of a file, which is the only one of a small file
func (p *progressReport) endFile(filesCopied int64) error {
	if p.info.ActiveFileSize.Sent < p.info.ActiveFileSize.Total {
		p.send(p.info.ActiveFileSize.Total)
	}

	p.info.FilesSent = filesCopied
	p.info.FilesSentProgress = percent(filesCopied, p.info.TotalFiles)

	return p.err
}

func (p *progressReport) complete() error {
	p.info.Status = mtpx.Completed
	p.notify()

	return p.err
}

func percent(part, total int64) float32 {
	return mtpx.Percent(float32(part), float32(total))
}

func megabytesPerSecond(size int64, elapsed time.Duration) float64 {
	if elapsed <= 0 {
		return 0
	}

	return math.Round(float64(size)/1e6/elapsed.Seconds()*100) / 100
}
