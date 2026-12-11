# Getting started

## 1. Install

Get TwinDesk from the [fork’s releases](https://github.com/alexfoxtm/TwinDesk/releases). Use the
[build instructions](../../README.md#build-from-source) when an installer for your device is unavailable.

| Device | Package |
|---|---|
| Mac | Use the fork’s signed Mac build |
| Android or Android TV | Use the APK for your device. The Mac can install the full phone build later |
| iPhone and iPad | Sideload the fork IPA, or use [TwinDesk Web](#iphone-or-ipad-without-an-app) |

## 2. First launch

**Mac.** Open TwinDesk. When macOS says it can't verify it, click **Done**, then **System Settings ›
Privacy & Security › Open Anyway**. If it says TwinDesk **is damaged**, it isn't. Run
`xattr -dr com.apple.quarantine /Applications/TwinDesk.app` and open it again. Then the Setup screen
asks for **Screen Recording**, **Accessibility** and **Input Monitoring**.

**Android.** Allow your browser or Files app to install apps, and if Play Protect warns, **More
details › Install anyway**. Android 13 and later grey out notification access and Accessibility in
an app installed by hand: **Settings › Apps › TwinDesk › ⋮ › Allow restricted settings**.

## 3. Pair

Open TwinDesk on both devices. They find each other on the same network, over Bluetooth, or over a
phone's USB cable.

- **Computer and computer.** Pick the other computer and check that both show the same 6-digit code.
- **Phone.** On the phone, Connect › Nearby, or scan the computer's QR code. On a USB cable, click
  **Allow**.
- **Away from home.** Both devices on the same [Tailscale](https://tailscale.com) tailnet find each other.

You pair once. After that, devices connect by themselves whenever they can reach each other.

## 4. Turn on what you want

Every feature starts off and isn't loaded until you switch it on. Each two-way feature has a switch
per direction, named after your devices. General › Modules hides pages you never use.

On Android, open **General › General › Charging limit alert** and save a battery percentage.
TwinDesk posts a notification on this phone when charging crosses that level. Clear the field
and save to turn it off. For alerts in the background, allow notifications and keep TwinDesk running
with **Run in the background** enabled.

## Android: wireless debugging, once

Files, the clipboard, notifications, calls, texts and photos work right away. The phone's **screen**,
its **apps in windows**, **touch**, your **mouse and keyboard on the phone**, its **camera** and its
**sound** go through wireless debugging:

1. Connect › the wireless debugging card (on the computer or the phone) walks you through it.
2. On the phone: **Developer options › Wireless debugging › Pair device with pairing code**, and type
   the code on the computer, or in TwinDesk's notification on the phone.
3. From then on TwinDesk turns wireless debugging on when it needs it and follows its port.

On a Mac connected directly to Android 11 or later, select photos in **Photos** and choose
**Save and move to Trash**. TwinDesk saves new copies in your receive folder and checks every
file. After all copies pass, confirm **Move originals to Trash** on the Mac, then tap the phone’s
notification and approve Android’s Trash prompt. **Keep originals** leaves the saved copies on
the Mac. Select photos by themselves to use Move. **Save** copies photos or videos and keeps the
originals on the phone. If Android withholds the original bytes, including photo location
metadata, TwinDesk keeps that photo on the phone.

**Xiaomi, Redmi and POCO** also need **Developer options › USB debugging (Security settings)**,
or the screen shows but taps are refused.

The **full app** (notification access, texts and Accessibility) is installed by the computer over
wireless debugging (Phone › Notifications from the phone). Your settings and pairing stay.

On macOS, open **Mirroring › Phone windows › Window controls** and choose
**Bottom bar** to place Back, Home and Recents below the phone picture. App windows put Back and Home there.
Choose **Window toolbar** to return navigation to the toolbar.

In the computer’s **Apps** grid, choose **App info** under an app to open its details in Android Settings. If TwinDesk is in the background and Android requires a tap, open the notification on the phone. This works without wireless debugging.

## iPhone or iPad without an app

Turn on **TwinDesk Web** on a computer, then type `twindesk.local` in Safari on the iPhone and pair
with the QR code or the code. **Share › Add to Home Screen** makes it an app. For more (Share Screen,
background Bluetooth, Photos), install the IPA with AltStore or SideStore, or let the computer sign
it with your Apple ID (TwinDesk iPhone page).

## A TV (Android TV or Google TV)

Install **TwinDesk TV** (`TwinDesk-TV-<version>.apk` on the releases page; Android TV 7.0 and later) with
a file manager or `adb install`. Open it on the TV: computers with TwinDesk open on the same network
are listed. Pick one, check that the TV and the computer show the same code, and confirm on both.
Then, from the computer: Share screen picks the TV like a phone, Audio plays on it, and File Sharing
sends files to its Downloads › TwinDesk. For the computer's cursor and keyboard on the TV, switch on
**TwinDesk TV: cursor and keyboard** in the TV's Settings › Accessibility, then place the TV next to
the computer's screen as you would a phone.

## Many devices at once

Two devices work one-to-one out of the box. For three or more at the same time, turn on
**Multi-device** ([how it works](../multi-device.md)). With only two devices, keep it off.

Stuck? See [Troubleshooting](troubleshooting.md).
