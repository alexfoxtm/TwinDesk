# TwinDesk Privacy Policy

_Last updated: 26 December 2026_

TwinDesk connects your own computers, phones and tablets so they work as one desk. It is free, open source software (GPL-3.0), originally created by Inuka Asith and contributors. This policy covers alexfoxtm’s fork on every platform (macOS, Android, Android TV, iPhone, iPad, and TwinDesk Web).

## The short version

- **No account.** TwinDesk has no sign-up and no TwinDesk server.
- **No tracking.** TwinDesk does not send analytics or crash reports to the developer. Paired computers can share diagnostic and crash logs.
- **Sharing.** Native sessions encrypt control traffic. You can choose unencrypted file transfers in Direct mode, use TwinDesk Web over HTTP or exchange files with unpaired LocalSend devices.
- **We never see it.** The developer has no way to see, collect or sell your data.

## What TwinDesk handles, and where it goes

### Between your devices

When you pair devices, TwinDesk sends the content of the features you use directly from one of your devices to another. Connections can use your local network, Bluetooth, a USB cable, Tailscale or a relay you configure. That content can include:

- screen images and audio
- mouse, keyboard, touch and pen input
- clipboard contents
- files you send or drag
- notifications from your phone, with their text and pictures
- calls (ringing, answering, dialling, contact names and numbers, and call audio)
- text messages, contacts and call history the phone app shows
- photos and files you choose to open from the phone
- how many new photos and videos the phone's camera took, when you switch on that notification on a Mac (a count only: no picture, name, place or time)
- the apps you open from the other device
- shared folders, and the terminal when you turn it on

Manual numeric pairing requires confirmation on both devices. In Multi-device mode, automatic joining lets a paired computer introduce other computers without another code exchange. Native Mac control sessions use TLS pinned to the paired certificate. If you turn off **Encrypt file transfers** in Direct mode and the other device allows it, file contents can travel over plain HTTP.

With LocalSend enabled, the Mac or Android phone announces its name, certificate fingerprint and receiving port on the local network. You can send files to a device you choose without pairing. Incoming transfers require acceptance.

### TwinDesk Web

If you turn on TwinDesk Web, your computer serves TwinDesk's pages to browsers on your local network. A browser can load the pairing page before pairing. The HTTPS page uses an encrypted WebSocket. The HTTP page uses an unencrypted WebSocket. The browser saves pairing credentials locally and includes the device ID and key in the page’s URL fragment.

### Stored on your devices

TwinDesk keeps these on the device they belong to:

- settings and pairing keys
- received files, in the folder you choose
- app logs. In Multi-device mode, paired computers can automatically copy TwinDesk and crash logs from one another. Sharing and collection are both on by default and can be switched off separately. Debug permissions also allow remote log requests.
- Android diagnostic logs of app and connection events. Sharing is on by default. A paired Mac can request them on an eligible local network, subject to the [Debug checks](docs/debug.md#android-app-diagnostic-logs).

If you turn on **Back up new camera photos** on your paired Android phone and Mac, TwinDesk copies
new camera photos to the folder you choose on the Mac. The copy includes original metadata, such as
location when the photo has it. Android asks for photo-location access when you turn backup on.
TwinDesk keeps a local record of saved copies to avoid duplicates. Turning backup off stops new
copies; existing copies stay in your folder.

If you turn on **Keep history**, your clipboard history and phone notifications are kept encrypted, for as long as you choose. You can clear them at any time. Uninstalling TwinDesk, or deleting its folder, removes them.

### Phone permissions (Android)

The Android app asks for permissions only for the features that need them, such as:

- notifications, calls, contacts and call history: for the calls and notifications features
- photos and files: for browsing them from your computer
- microphone: for call and sound sharing
- screen capture: for mirroring your phone
- nearby devices and location for discovery on older Android versions. Photo backup separately requests access to location metadata so it can copy original photos.

## Services TwinDesk contacts

TwinDesk itself runs no server. It contacts these outside services only for the purposes described:

- **GitHub** (github.com, api.github.com)
  - The Mac, Android phone and iOS apps check the fork’s releases and can download updates. The Mac includes its installed version and, when available, fork build number in the update request’s User-Agent.
- **Tailscale** provides sign-in and network coordination when you use TwinDesk Network.
- **Your own relay** receives the connecting IP addresses, a certificate-derived computer ID and the optional relay key. The native session inside the relay remains encrypted.
- **Web Push** delivers alerts if you subscribe in TwinDesk Web. The Mac stores the subscription endpoint and keys and sends the browser’s push service an encrypted alert. Depending on your settings, an alert can include clipboard text or a notification.
- **Apple** (only if you use *Install on iPhone*)
  - **Why:** to sign TwinDesk for your iPhone or iPad with your own Apple ID and install it. TwinDesk signs in to Apple the way Apple's developer tools do.
  - **What is sent:** your Apple ID and password, sent only to Apple and used only for that sign-in. TwinDesk never stores your password. The certificate and sign-in session it needs to renew the app are kept on your iPhone, in its Keychain. Unless you turn *Keep a copy* off, an encrypted copy is also kept on your computer, protected by the system's secure storage.
- **Anisette server** (only if you use *Install on iPhone*)
  - **Why:** Apple's sign-in needs device identification data, which TwinDesk gets from a public anisette server (`ani.iloader.app`, run by a third party).
  - **What is sent:** TwinDesk never sends your Apple ID or password to it. The server does hold the device identity that Apple trusts after you complete two-factor verification.
- **Links you open** (the website, the source code)
  - These open in your browser, under that website's own policy.

The Microsoft Store, Google Play, Apple and other stores you get TwinDesk from have their own privacy policies for what they collect about installs and purchases.

## Children

TwinDesk does not knowingly collect any data from anyone, including children under 13.

## Your choices

- Every feature that shares something can be turned off. So can every pairing.
- Uninstalling TwinDesk stops all of it.
- You can delete TwinDesk's data folder:
  - `~/Library/Application Support/io.github.alexfoxtm.twindesk` on macOS (settings, pairing keys and identity)
  - `~/Library/Logs/AlexfoxtmTwinDesk` on macOS (logs)

Because TwinDesk doesn't collect your data, there is nothing on our side to request, export or delete.

## Changes

If this policy changes, the new version is published here with a new date. The full history is in the project's source code.

## Contact

Questions about privacy: open an issue at <https://github.com/InukaAsith/TwinDesk/issues>.
