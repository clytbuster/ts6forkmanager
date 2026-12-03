package main

import (
	"math"
	"sync"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
)

// receiverReport keeps what a viewer's RTCP receiver reports last said about
// one of the tracks we send it: packet loss and jitter on the way from the
// sidecar to that viewer. pion's PeerConnection.GetStats() has no such values
// for senders (v4.2.20 collects stats for receivers only), so drainRTCP reads
// them off the RTCP it already has to read for the NACK responder.
type receiverReport struct {
	mu sync.Mutex
	// clockRate is the track's RTP clock rate, to turn jitter (in RTP
	// timestamp units, RFC 3550 6.4.1) into time; 0 leaves jitterMs out.
	clockRate uint32
	reports   uint64
	// Fields of the latest report block for our SSRC.
	totalLost    int32
	fractionLost uint8
	jitter       uint32
	last         time.Time
}

func newReceiverReport(track *webrtc.TrackLocalStaticRTP) *receiverReport {
	return &receiverReport{clockRate: track.Codec().ClockRate}
}

// record takes the report blocks about ssrc out of one RTCP compound packet.
// A viewer sends one compound for all our tracks, and pion hands it to every
// sender it names, so the blocks about the other track are skipped here.
func (r *receiverReport) record(pkts []rtcp.Packet, ssrc uint32, now time.Time) {
	for _, pkt := range pkts {
		var blocks []rtcp.ReceptionReport
		switch p := pkt.(type) {
		case *rtcp.ReceiverReport:
			blocks = p.Reports
		case *rtcp.SenderReport:
			blocks = p.Reports
		default:
			continue
		}
		for _, b := range blocks {
			if b.SSRC != ssrc {
				continue
			}
			r.mu.Lock()
			r.reports++
			r.totalLost = signed24(b.TotalLost)
			r.fractionLost = b.FractionLost
			r.jitter = b.Jitter
			r.last = now
			r.mu.Unlock()
		}
	}
}

// signed24 reads the cumulative loss, a 24-bit two's complement number: it
// goes below zero when duplicates arrived (RFC 3550 6.4.1).
func signed24(v uint32) int32 {
	v &= 0xFFFFFF
	if v&0x800000 != 0 {
		return int32(v) - 0x1000000
	}
	return int32(v)
}

// snapshot is the /stats view of the latest report; until the first one
// arrived, only "reports": 0.
func (r *receiverReport) snapshot() map[string]interface{} {
	if r == nil {
		return map[string]interface{}{"reports": uint64(0)}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]interface{}{"reports": r.reports}
	if r.reports == 0 {
		return out
	}
	out["packetsLost"] = r.totalLost
	// Share of packets lost since the viewer's previous report, 0..1.
	out["fractionLost"] = round3(float64(r.fractionLost) / 256)
	if r.clockRate > 0 {
		out["jitterMs"] = round3(float64(r.jitter) * 1000 / float64(r.clockRate))
	}
	out["lastReportAt"] = r.last.UTC().Format(time.RFC3339Nano)
	return out
}

func round3(f float64) float64 { return math.Round(f*1000) / 1000 }

// drainRTCP reads a sender's incoming RTCP until the connection closes, so the
// interceptors (NACK responder, reports) get to act on it, and keeps the
// viewer's receiver reports about this sender's track in rr.
func drainRTCP(sender *webrtc.RTPSender, rr *receiverReport) {
	buf := make([]byte, 1500)
	var ssrc uint32
	for {
		n, _, err := sender.Read(buf)
		if err != nil {
			return
		}
		if rr == nil {
			continue
		}
		if ssrc == 0 {
			// Read only returns once Send ran, so the SSRC is final by now.
			if enc := sender.GetParameters().Encodings; len(enc) > 0 {
				ssrc = uint32(enc[0].SSRC)
			}
			if ssrc == 0 {
				continue
			}
		}
		// A packet that does not parse is skipped, never a reason to stop
		// reading: that would end the NACK responder's input too.
		pkts, err := rtcp.Unmarshal(buf[:n])
		if err != nil {
			continue
		}
		rr.record(pkts, ssrc, time.Now())
	}
}
