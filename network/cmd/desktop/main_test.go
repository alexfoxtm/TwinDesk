package main

import (
	"bytes"
	"encoding/json"
	"strconv"
	"testing"

	"twindesk.local/embedded/engine"
)

func TestDesktopStatusLine(t *testing.T) {
	var fast, slow bytes.Buffer
	fastOut := json.NewEncoder(&fast)
	slowOut := json.NewEncoder(&slow)
	line := []byte(`{"id":7,"request":{"op":"status"}}`)
	if id, ok := desktopStatusID(line); !ok || id != 7 {
		t.Fatalf("id = %d, %v", id, ok)
	}
	if err := dispatchDesktopLine(fastOut, line); err != nil {
		t.Fatal(err)
	}
	if err := dispatchDesktopLine(slowOut, []byte(`{"id":7, "request": {"op": "status"}}`)); err != nil {
		t.Fatal(err)
	}
	if fast.String() != slow.String() {
		t.Fatalf("fast %s, slow %s", fast.String(), slow.String())
	}
	if _, ok := desktopStatusID([]byte(`{"id":7,"request":{"op":"status","port":1}}`)); ok {
		t.Fatal("extra fields took the fast path")
	}
	var extra bytes.Buffer
	if err := dispatchDesktopLine(json.NewEncoder(&extra), []byte(`{"id":7,"request":{"op":"status","port":1}}`)); err != nil {
		t.Fatal(err)
	}
	if extra.String() != fast.String() {
		t.Fatalf("extra fields changed the status reply: %s vs %s", extra.String(), fast.String())
	}
	var skipped bytes.Buffer
	if err := dispatchDesktopLine(json.NewEncoder(&skipped), []byte(`{"id":0,"request":{"op":"status"}}`)); err != nil || skipped.Len() != 0 {
		t.Fatalf("id 0 wrote %q, %v", skipped.Bytes(), err)
	}
	for _, id := range []uint64{1, 9, 10, 42, 999999999999, ^uint64(0)} {
		raw := []byte(`{"id":` + strconv.FormatUint(id, 10) + `,"request":{"op":"status"}}`)
		got, ok := desktopStatusID(raw)
		if !ok || got != id {
			t.Fatalf("id %d parsed as %d, %v", id, got, ok)
		}
		var call struct {
			ID uint64 `json:"id"`
		}
		if json.Unmarshal(raw, &call) != nil || call.ID != id {
			t.Fatalf("json id %d parsed as %d", id, call.ID)
		}
	}
	for _, raw := range []string{
		`{"id":01,"request":{"op":"status"}}`,
		`{"id":-1,"request":{"op":"status"}}`,
		`{"id":1.0,"request":{"op":"status"}}`,
		`{"id":18446744073709551616,"request":{"op":"status"}}`,
		`{"id":21000000000000000000,"request":{"op":"status"}}`,
		`{"id":30000000000000000000,"request":{"op":"status"}}`,
		`{"id":99999999999999999999,"request":{"op":"status"}}`,
		"",
	} {
		if _, ok := desktopStatusID([]byte(raw)); ok {
			t.Fatalf("accepted %s", raw)
		}
	}
	var overflow bytes.Buffer
	if err := dispatchDesktopLine(json.NewEncoder(&overflow), []byte(`{"id":21000000000000000000,"request":{"op":"status"}}`)); err != nil || overflow.Len() != 0 {
		t.Fatalf("overflow id wrote %q, %v", overflow.Bytes(), err)
	}
}

func BenchmarkDesktopLine(b *testing.B) {
	line := []byte(`{"id":42,"request":{"op":"status"}}`)
	var buf bytes.Buffer
	out := json.NewEncoder(&buf)
	for b.Loop() {
		buf.Reset()
		if dispatchDesktopLine(out, line) != nil {
			b.Fatal("dispatch")
		}
	}
}

func BenchmarkDesktopLineJSON(b *testing.B) {
	line := []byte(`{"id":42,"request":{"op":"status"}}`)
	var buf bytes.Buffer
	out := json.NewEncoder(&buf)
	for b.Loop() {
		buf.Reset()
		var call struct {
			ID      uint64          `json:"id"`
			Request json.RawMessage `json:"request"`
		}
		if json.Unmarshal(line, &call) != nil || call.ID == 0 {
			b.Fatal("unmarshal")
		}
		if engine.EncodeDesktopReply(out, call.ID, string(call.Request)) != nil {
			b.Fatal("encode")
		}
	}
}
