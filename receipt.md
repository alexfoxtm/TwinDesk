# Session return receipt

Focused test: iOS Connect/Disconnect returns to its own session (TwinDesk fork worktree).

- Branch: `t3/495ff8cd`
- Base: `9b06abbc`
- Fixture head: `894f3f2c` (this receipt is committed after it)
- Scope: `ios/TwinDesk/Core` only, no Share extension, no ReplayKit, no device, no network.

## What was read

`ios/TwinDesk/Core/Link.swift` (connect, disconnect, move/promote, onWelcome, onClose,
closeSocket, sessionID and FileRoute), `Core.swift` (connect, disconnect, resume,
retryLater, linkWelcome/linkMessage/linkClosed), `BleGuard.swift` (ReverseBle, BleAttempt),
`Usb.swift` (moveOn after a deliberate Disconnect), `Store.swift` (lastHostId, sameMacPair),
`docs/mesh.md` ("Disconnect … no reconnect until Connect"), `docs/tests.md` (the mobile
connect row), and `network/test-mobile-connect.py`, which already compiles the real iOS
Connect branches with synthetic networks and hosts.

## The fixture

The Swift half of `network/test-mobile-connect.py` gained a focused block. It drives the
production `TailnetDial`, `ReverseBle`, `Core.connect`/`connectTailnet`/`bleInvite` with the
harness's synthetic store, hosts and dial sinks.

| Moment | Assertion | Result |
|---|---|---|
| Connected to A | An automatic return may take A's session | pass |
| Disconnect | An automatic return takes nothing | pass |
| Disconnect | The dial queued before it is spent | pass |
| Another device appears | That session is never the old dial's | pass |
| Connect A again | The old dial is not revived | pass |
| Connect A again | A fresh dial returns to A | pass |
| Disconnect, explicit Connect | It still reaches A | pass |
| Live session | A reverse Bluetooth invitation is not taken over | pass |
| After Disconnect | An invitation is not permission | pass |
| Another device | Its invitation is refused | pass |
| Connect A again | A's own invitation is eligible | pass |
| Bluetooth invite after Disconnect | Starts nothing | pass |
| Bluetooth invite after Connect again | Goes through | pass |
| Another device's Bluetooth invite | Starts nothing | pass |

No defect was found in these rules; no production file changed.

Observations, not defects proven here: `kotlinc` is not installed on this machine, so only
the Swift half ran; the Kotlin half is untouched and still needs a machine with kotlinc.
Separately, iOS `Core`'s scheduled return (`resumeHost`/`resumeUntil`) has no generation
fence like Android's `returnGeneration`, so a queued return is not provably stale after an
explicit choice in every path. This fixture stubs `Link`, so it neither proves nor fixes
that; it is left for the owner.

## Docs row

Intended for `docs/tests.md`, deliberately not added there by this task:

| iOS Connect/Disconnect returns to its own session | A Disconnect, another device, or a changed epoch never takes the next session | An automatic tailnet dial to the selected computer is allowed while connected, refused after Disconnect, refused for another device, and spent after Connect again; a fresh dial returns to the chosen one; an explicit Connect still reaches it; a reverse Bluetooth invitation is refused on a live session, after Disconnect and for another device, and accepted again for the saved computer | `network/test-mobile-connect.py` (Swift half) | unit (swiftc, synthetic network and hosts) | new |

## Exits

From the repository root, the Swift half was extracted without running the Kotlin half
(`kotlinc` absent) and run in `~/orca/tmp`:

```
python3 - (extract the swift string up to the TemporaryDirectory block)   exit 0
xcrun swiftc main.swift -o connect                                        exit 0
./connect                                                                exit 0
```

Output ends with `iOS session return checks passed`. A mutant with one expectation
flipped (`newDial.next … == "none"`) exited 1, and a mutant flipping the post-Disconnect
Bluetooth check printed `FAIL: a Bluetooth invitation after Disconnect starts nothing`
and exited 1, so the new checks are live. `python3 -m py_compile
network/test-mobile-connect.py` exited 0.
