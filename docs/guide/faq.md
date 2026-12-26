# FAQ

**Is it free?**
Yes, and open source under the GPL-3.0. No account, no subscription, no ads. If you'd like to help,
see [SPONSOR.md](../../SPONSOR.md).

**Does anything go through a server?**
Devices can connect directly on your network. If you configure [your own relay](../relay.md),
an Android phone can also connect to your Mac through that server. See
[Privacy and security](privacy-and-security.md) for other services TwinDesk contacts.

**Can I use it over mobile data?**
Yes, with Tailscale on both devices. TwinDesk dials the computer's Tailscale address when it can't
find it nearby. Without Tailscale, a phone and a computer near each other still connect over
Bluetooth, and TwinDesk brings up Wi-Fi Direct for screens and big files.

**Which devices work together?**
A Mac can pair with another Mac, an Android phone, an iPhone, an iPad or an Android TV.
Android phones and iPhones can also pair with each other. Browsers pair with the Mac that
serves TwinDesk Web. Use [Multi-device](../multi-device.md) for multiple sessions on a Mac.

**Do both devices need the same version?**
No, but update both. A newer TwinDesk talks to an older one, and a feature that needs both sides
switches on once both have it. Overview shows the other side's version in red when it's older.

**Why does the Android app need wireless debugging?**
Android lets only privileged apps show the phone's screen, open apps on other displays and inject
touch. Wireless debugging gives TwinDesk that, once, without root. Everything else works without it.

**Why are there two Android APKs?**
Play Protect blocks downloaded apps that read notifications or texts or use Accessibility. The
normal APK leaves those out. The full one has them, and the computer installs it for you over
wireless debugging, keeping your settings.

**Do I need an app on my iPhone?**
No. In Safari, open one of the addresses your Mac lists under **TwinDesk Web › Addresses**.
The app adds Share Screen, Photos and staying connected over Bluetooth.

**Can it control the login screen?**
macOS reserves control of its login and lock screens.

**Is Electron heavy?**
TwinDesk uses Electron for its windows and media. Input and files run in native code and a separate
process. With the window open and a phone connected, all of TwinDesk used about 147 MB on a MacBook
Air ([more](../../README.md#electron)).

**How do I translate it?**
See [Languages](../i18n.md). Translations are welcome as pull requests.

**Where do I report a bug or a security problem?**
Bugs in [Issues](https://github.com/alexfoxtm/TwinDesk/issues), with the log from Open log folder.
Security problems privately, as [SECURITY.md](../../SECURITY.md) says.
