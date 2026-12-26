# Known limitations

What TwinDesk can't do yet, or can't do because of the operating system. Each line links to its
issue when there is one.

## Every platform

- **Away from home.** A paired Android phone can reach your Mac over Tailscale or through
  [a relay you run](../relay.md).
- **Pairing tokens are files** protected by your account's file permissions, not the keychain
  ([SECURITY.md](../../SECURITY.md#known-limitations)).

## Mac

- **Notarization.** The DMG isn't notarized, so Gatekeeper asks once (#75).
- **Notification pop-up pause.** While Calls › Pause is on, a TwinDesk pop-up for a
  notification that sounded on the phone keeps the computer's media paused until that
  window closes. A Reply left open and a progress notification that has not finished stay
  in that pause. There is no time limit. A silent pop-up does not pause media.

## Android

- **Wireless debugging** (Android 11 or later) is needed for the screen, apps in windows, touch, the
  camera and the phone's sound. Files, clipboard, notifications, calls, texts and photos don't need it.
- **Samsung DeX:** the shared pointer can't move from the tablet to an external DeX display (#127).
- **The phone connects to one computer at a time** in one-to-one mode. Multi-device lifts that.

## iPhone and iPad

- **No App Store version.** The IPA is installed with AltStore, SideStore or the computer's TwinDesk
  iPhone page, and a free Apple ID's signature lasts 7 days, so it's refreshed by itself.
- **Calls and texts** are unavailable. When enabled, **Phone Files** can browse only
  TwinDesk’s own folder in Files.
- **The computer's mouse doesn't cross onto an iPhone.** iOS doesn't allow input from other apps.
- **In the background**, TwinDesk prefers Bluetooth by default. Active screen sharing and file
  transfers prevent the switch. Under **General › Background**, choose **Wi-Fi** to stay on
  the network while iOS keeps TwinDesk running.

## Multi-device (Mesh)

- Up to **10 devices** at once.
- **ReZume** works with one device at a time: pick it under ReZume with. Documents travel through Files,
  so the device you pick becomes the selected one while a document goes. App windows and documents edited
  in place are one-to-one only.
- **Mouse and keyboard over Bluetooth** is limited by which side dialled. A session the Mac dialled has no Bluetooth path.
- **TwinDesk iPhone** signs one iPhone at a time.
- **Drop** reaches only devices with Drop on, and a computer with it off doesn't pass messages on. A
  phone joins through the computer it's connected to; files in Drop are 5 MB at most, except that an Android phone sends a larger picture as a smaller JPEG, and an iPhone does the same for pictures chosen in the Photos picker and for pictures picked in Files up to 64 MB, including a non-plain picture at or under 5 MB. A picture the encoder cannot convert, such as an SVG, is not posted. A Live Photo is converted only when the picker reports an image extension. Which extension it reports first has not been checked, because that would mean opening Photos and picking one. A multi-page picture becomes the first frame only (anything else the iPhone file picker picks is still refused over 5 MB; File Sharing has no limit).
- **Jump to a device** shortcuts work at home as global shortcuts. While
  driving another computer they work everywhere.
- **Controller sharing** sends only while a TwinDesk window is on screen (not minimized or hidden), to
  the computers picked under Share my controller with other computers (several in Multi-device). A computer plays one shared controller at a time. A Mac
  can send its controller but not receive one (macOS has no virtual controller driver).
- **More than one screen to the same device** needs TwinDesk 3.3.0 on that device and comes as up to four
  streams; an older device gets the second screen in place of the first.
- **Mesh managers** are computers only (TwinDesk Professional or a Mac). A phone sees the mesh's computers but
  unlocks only the one it's connected to, and only a TwinDesk Professional computer.
- With only two devices, keep Multi-device off: one-to-one has everything, with less to set up.
