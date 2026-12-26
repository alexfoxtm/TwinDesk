package engine

import (
	"strconv"
	"sync"
	"unicode/utf8"
)

// replyFree keeps scratch buffers for the native ABI. Writers must copy
// before the buffer goes back, which string() and json.Encoder both do.
// A short free list, not sync.Pool: the race detector drops pooled objects
// at random, which makes the desktop reply allocation check flake.
var replyFree struct {
	sync.Mutex
	list []*[]byte
}

func getReplyBuf() *[]byte {
	replyFree.Lock()
	n := len(replyFree.list)
	if n > 0 {
		bp := replyFree.list[n-1]
		replyFree.list[n-1] = nil
		replyFree.list = replyFree.list[:n-1]
		replyFree.Unlock()
		return bp
	}
	replyFree.Unlock()
	b := make([]byte, 0, 256)
	return &b
}

func putReplyBuf(bp *[]byte, buf []byte) {
	if cap(buf) > 64*1024 {
		return
	}
	*bp = buf[:0]
	replyFree.Lock()
	if len(replyFree.list) < 8 {
		replyFree.list = append(replyFree.list, bp)
	}
	replyFree.Unlock()
}

func marshalReply(r reply) string {
	bp := getReplyBuf()
	buf := appendReply((*bp)[:0], r)
	out := string(buf)
	putReplyBuf(bp, buf)
	return out
}

func appendReply(dst []byte, r reply) []byte {
	dst = append(dst, `{"ok":`...)
	dst = appendBool(dst, r.OK)
	if r.Error != "" {
		dst = append(dst, `,"error":`...)
		dst = appendJSONString(dst, r.Error)
	}
	if r.State != "" {
		dst = append(dst, `,"state":`...)
		dst = appendJSONString(dst, r.State)
	}
	// omitzero: a nil peer list is omitted and a non-nil empty list is [].
	if r.Peers != nil {
		dst = append(dst, `,"peers":[`...)
		for i := range r.Peers {
			if i > 0 {
				dst = append(dst, ',')
			}
			dst = appendPeer(dst, r.Peers[i])
		}
		dst = append(dst, ']')
	}
	if r.Name != "" {
		dst = append(dst, `,"name":`...)
		dst = appendJSONString(dst, r.Name)
	}
	if r.DisplayName != "" {
		dst = append(dst, `,"displayName":`...)
		dst = appendJSONString(dst, r.DisplayName)
	}
	if r.SelfID != "" {
		dst = append(dst, `,"selfID":`...)
		dst = appendJSONString(dst, r.SelfID)
	}
	if r.Account != "" {
		dst = append(dst, `,"account":`...)
		dst = appendJSONString(dst, r.Account)
	}
	if r.Tailnet != "" {
		dst = append(dst, `,"tailnet":`...)
		dst = appendJSONString(dst, r.Tailnet)
	}
	if r.AuthURL != "" {
		dst = append(dst, `,"authURL":`...)
		dst = appendJSONString(dst, r.AuthURL)
	}
	if r.Port != 0 {
		dst = append(dst, `,"port":`...)
		dst = strconv.AppendInt(dst, int64(r.Port), 10)
	}
	if r.Handle != "" {
		dst = append(dst, `,"handle":`...)
		dst = appendJSONString(dst, r.Handle)
	}
	if r.Token != "" {
		dst = append(dst, `,"token":`...)
		dst = appendJSONString(dst, r.Token)
	}
	if r.Peer != "" {
		dst = append(dst, `,"peer":`...)
		dst = appendJSONString(dst, r.Peer)
	}
	if r.Generation != "" {
		dst = append(dst, `,"generation":`...)
		dst = appendJSONString(dst, r.Generation)
	}
	if r.RemoteRevoked != nil {
		dst = append(dst, `,"remoteRevoked":`...)
		dst = appendBool(dst, *r.RemoteRevoked)
	}
	if r.Warning != "" {
		dst = append(dst, `,"warning":`...)
		dst = appendJSONString(dst, r.Warning)
	}
	return append(dst, '}')
}

func appendPeer(dst []byte, p peerLabel) []byte {
	dst = append(dst, `{"id":`...)
	dst = appendJSONString(dst, p.ID)
	dst = append(dst, `,"name":`...)
	dst = appendJSONString(dst, p.Name)
	if p.DisplayName != "" {
		dst = append(dst, `,"displayName":`...)
		dst = appendJSONString(dst, p.DisplayName)
	}
	dst = append(dst, `,"online":`...)
	dst = appendBool(dst, p.Online)
	return append(dst, '}')
}

func appendBool(dst []byte, v bool) []byte {
	if v {
		return append(dst, "true"...)
	}
	return append(dst, "false"...)
}

const jsonHex = "0123456789abcdef"

// appendJSONString matches encoding/json with HTML escaping on.
func appendJSONString(dst []byte, src string) []byte {
	dst = append(dst, '"')
	start := 0
	for i := 0; i < len(src); {
		if b := src[i]; b < utf8.RuneSelf {
			if b >= 0x20 && b != '"' && b != '\\' && b != '<' && b != '>' && b != '&' {
				i++
				continue
			}
			dst = append(dst, src[start:i]...)
			switch b {
			case '\\', '"':
				dst = append(dst, '\\', b)
			case '\b':
				dst = append(dst, '\\', 'b')
			case '\f':
				dst = append(dst, '\\', 'f')
			case '\n':
				dst = append(dst, '\\', 'n')
			case '\r':
				dst = append(dst, '\\', 'r')
			case '\t':
				dst = append(dst, '\\', 't')
			default:
				dst = append(dst, '\\', 'u', '0', '0', jsonHex[b>>4], jsonHex[b&0xF])
			}
			i++
			start = i
			continue
		}
		n := len(src) - i
		if n > utf8.UTFMax {
			n = utf8.UTFMax
		}
		c, size := utf8.DecodeRuneInString(src[i : i+n])
		if c == utf8.RuneError && size == 1 {
			dst = append(dst, src[start:i]...)
			// encoding/json replaces one invalid byte with U+FFFD, not the \u escape.
			dst = append(dst, "\ufffd"...)
			i += size
			start = i
			continue
		}
		if c == '\u2028' || c == '\u2029' {
			dst = append(dst, src[start:i]...)
			dst = append(dst, '\\', 'u', '2', '0', '2', jsonHex[c&0xF])
			i += size
			start = i
			continue
		}
		i += size
	}
	dst = append(dst, src[start:]...)
	return append(dst, '"')
}
