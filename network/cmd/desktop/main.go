// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Private stdio adapter for the same embedded node used by the mobile bridges.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"

	"twindesk.local/embedded/engine"
)

func main() {
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 8192), 32*1024)
	out := json.NewEncoder(os.Stdout)
	for in.Scan() {
		if dispatchDesktopLine(out, in.Bytes()) != nil {
			break
		}
	}
	engine.Call(`{"op":"stop"}`)
}

var (
	desktopStatusHead = []byte(`{"id":`)
	desktopStatusTail = []byte(`,"request":{"op":"status"}}`)
)

// desktopStatusID accepts the Mac poll line JSON.stringify emits for status.
// Any other shape, including whitespace, returns false so the caller uses encoding/json.
func desktopStatusID(line []byte) (uint64, bool) {
	if len(line) <= len(desktopStatusHead)+len(desktopStatusTail) ||
		!bytes.HasPrefix(line, desktopStatusHead) || !bytes.HasSuffix(line, desktopStatusTail) {
		return 0, false
	}
	digits := line[len(desktopStatusHead) : len(line)-len(desktopStatusTail)]
	if len(digits) == 0 || len(digits) > 20 || digits[0] == '0' {
		return 0, false
	}
	const (
		maxUint64Div10 = ^uint64(0) / 10
		maxUint64Mod10 = ^uint64(0) % 10
	)
	var id uint64
	for _, c := range digits {
		if c < '0' || c > '9' {
			return 0, false
		}
		d := uint64(c - '0')
		if id > maxUint64Div10 || (id == maxUint64Div10 && d > maxUint64Mod10) {
			return 0, false
		}
		id = id*10 + d
	}
	return id, true
}

func dispatchDesktopLine(out *json.Encoder, line []byte) error {
	if id, ok := desktopStatusID(line); ok {
		return engine.EncodeDesktopReply(out, id, `{"op":"status"}`)
	}
	var call struct {
		ID      uint64          `json:"id"`
		Request json.RawMessage `json:"request"`
	}
	if json.Unmarshal(line, &call) != nil || call.ID == 0 {
		return nil
	}
	return engine.EncodeDesktopReply(out, call.ID, string(call.Request))
}
