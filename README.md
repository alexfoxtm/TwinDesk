<p align="center">
  <img src=".github/assets/icon.png" width="96" alt="TwinDesk icon">
</p>

# TwinDesk

Connect your computers and mobile devices to share screens, files, clipboard contents, and input. Pair the devices you want to use together, then enable the features you need.

This is **alexfoxtm’s TwinDesk fork**, based on [InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk). It includes fork-specific device identities, embedded TwinDesk Network connections, Apple device support, and selected upstream fixes. The [upstream tracking ledger](UPSTREAMS.md) records the adopted changes.

[Releases](https://github.com/alexfoxtm/TwinDesk/releases) · [Get started](#get-started) · [Build from source](#build-from-source) · [User guide](docs/guide/README.md)

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/mac-phone-files.png" alt="TwinDesk on macOS showing Phone Files settings for a synthetic Pixel device, with download location and shared-folder controls"></td>
    <td width="50%"><img src="docs/screenshots/iphone-duo-overview.png" alt="TwinDesk on the unfolded iPhone Duo in landscape, showing the connection overview and page navigation"></td>
  </tr>
  <tr>
    <td><b>Mac</b> — Phone Files settings</td>
    <td><b>iPhone Duo</b> — landscape Overview</td>
  </tr>
</table>

These captures use demonstration data from this fork’s Mac renderer and iPhone simulator. They show source changes included in `main`. See the [screenshot notes](docs/screenshots/README.md) for their provenance.

## What you can do

- Use a computer’s mouse and keyboard across paired computers, and arrange screen-edge portals.
- Share a screen or receive a remote display, with the permissions and input controls exposed by each device.
- Transfer files, browse phone storage, and share folders.
- Share clipboard contents and notifications between the devices you authorize.
- Access Android phone screens and individual apps from a computer. Limited mirroring works without Wireless debugging.
- Connect an iPhone or iPad with the native app, or use TwinDesk Web where available.
- Connect several devices through Multi-device mode. See the [Mesh guide](docs/multi-device.md).

Feature availability depends on the operating system, connection type, and permissions. The [capability reference](docs/capabilities.md) and [known limitations](docs/guide/known-limitations.md) describe platform differences.

## Downloads

This fork ships macOS, iPhone, iPad, Android and Android TV. The Mac can serve TwinDesk Web. Older paired desktops keep their saved identities.

Use the **Assets** section of a release in [this fork’s releases](https://github.com/alexfoxtm/TwinDesk/releases). A release page may contain notes without an attached installer. Build from source when the package you need is absent.

The published [iOS build 103 release](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.0-103) includes `TwinDesk.ipa`. Read that release’s installation notes before sideloading it. It is an older package than the current source.

The original project distributes [TwinDesk 3.3.4](https://github.com/InukaAsith/TwinDesk/releases/tag/v3.3.4), Homebrew packages, and an [AltStore and SideStore source](https://raw.githubusercontent.com/InukaAsith/TwinDesk/main/altstore.json). This fork uses its own package and signing identities. For an existing installation, use an update with the matching identity and signing certificate.

## Get started

1. Install or build TwinDesk on the devices you want to connect, then open it on each one.
2. On a shared local network, select the other device in **Connection** or **Connect → Nearby**. Compare the pairing code or scan the pairing QR when prompted.
3. Enable the feature you want and grant the operating-system permissions it requests. Each device controls what it shares and receives.
4. For connections through the embedded network, sign in to **TwinDesk Network** on both devices with the same Tailscale account and approve pairing. Follow the [network setup](network/README.md).

On macOS, screen sharing needs Screen Recording access. Remote pointer and keyboard features need Accessibility and may need Input Monitoring. On Android, approve screen capture for Limited mirroring. Full (ADB) mirroring and individual app windows require debugging authorization. Files, clipboard, and notification access use their feature-specific permissions.

For the broader setup instructions, start with the [user guide](docs/guide/README.md). If a connection fails, use [troubleshooting](docs/guide/troubleshooting.md).

## Connections and privacy

Local devices can connect over their supported Wi-Fi, USB, Bluetooth, and direct wireless routes. The embedded TwinDesk Network provides a Tailscale route for paired devices across networks. Signing in, device approval, and reachability depend on the route you select. [Connection details](network/README.md)

Pairing and each feature’s permissions determine which devices can receive your screen, input, files, and other content. Review those controls on both ends of a connection. See [privacy and security](docs/guide/privacy-and-security.md) for the upstream protocol model and the [fork’s network documentation](network/README.md) for embedded-network behavior.

## Build from source

Clone this fork and check out the revision you intend to run.

```sh
git clone https://github.com/alexfoxtm/TwinDesk.git
cd TwinDesk
```

The repository contains separate platform projects. The Mac app uses Node.js and a native helper. Use the Go version required by [`network/go.mod`](network/go.mod) for embedded-network builds. The GitHub workflows document the platform toolchains used by this source revision.

### macOS

Install Xcode command-line tools and activate the Node.js version in [`.node-version`](.node-version), then run the development app.

```sh
cd mac
npm ci
npm run build:helper
npm start
```

Packaging also needs the native build dependencies and a configured signing identity. The fork’s build script validates the configured Apple Development identity. Check [`mac/build-app.sh`](mac/build-app.sh) before packaging. [`mac/fork-install.sh`](mac/fork-install.sh) can build matching Mac and Android packages with `--no-install`; its default invocation also installs them.

The Mac installer waits for the installed app’s main process to exit before replacing the bundle. After launch it logs the new main process PID and its `CFBundleVersion`. In-app updates also require the main process to exit before replacing the bundle or rolling back to the previous copy. A `twindesk-notify` command from the current profile can keep running through either operation.

### Android

Install JDK 21 and the Android SDK and NDK versions declared by the project. Build the distribution flavor you need.

```sh
cd android
./gradlew assembleStandardDebug
```

`standard`, `full`, and `fdroid` flavors have different service and update capabilities. Review [`android/app/build.gradle.kts`](android/app/build.gradle.kts) and the [Android build workflow](.github/workflows/build-android.yml) before creating a release. An update must use the signing certificate of the app already installed.

### iPhone and iPad

With Xcode, XcodeGen, and the required Go toolchain installed, build the unsigned IPA.

```sh
bash ios/build.sh
```

The output is `ios/dist/TwinDesk.ipa`. Sign it for the target device through your chosen Apple development or sideloading workflow. [`ios/ForkBuild.xcconfig`](ios/ForkBuild.xcconfig) supplies the fork build counter shared by the platform builds.

### Build checks and cleanup

Use a clean dedicated checkout of the exact commit. Run
`tools/build/local-build.sh ios <full-commit> --check` for a quick preflight,
or omit `--check` to build. Platforms are `mac`, `android`, `tv`, and `ios`.
The internal `mac-only` target builds the Mac app without an Android APK.
Prepare macOS dependencies with `npm ci` first. This entrypoint never
installs, pushes, or publishes; the Mac candidate uses the existing local
build signing policy, and the iOS/iPadOS IPA remains unsigned. Android
and TV local candidates are debug builds. The compile slot is shared
with release adapters; never delete its directory while another job may
own it. A timed-out or crashed slot must be inspected before reuse.

CI release attachments only come from a clean checkout of the current
fork main commit under a matching existing tag. Android and the APK
embedded in the Mac release require the existing update signing identity
and its configured fingerprint (`ANDROID_SIGNER_SHA256`); Mac release
attachments also require Developer ID signing, notarization, and a
verified team (`MAC_RELEASE_TEAM_ID`). CI sideloading IPA attachment
takes explicit opt-in and does not replace the local signed-device
workflow. Release jobs never create tags or overwrite an existing asset.

The generated IPA and Mac app are staged before replacing deliverables.
Keep signed known-good packages, checksums and device readback outside
temporary directories. The network cache defaults to
`~/Library/Caches/TwinDesk/network` on macOS and can be overridden with
`TWINDESK_NETWORK_CACHE`. Do not remove a generated Xcode network framework's
cache target while a checkout links to it. Do not reuse the old
release-168 scratch tree as a build recipe.

## Documentation and support

| Topic | Start here |
| --- | --- |
| Setup and troubleshooting | [User guide](docs/guide/README.md) |
| Feature and platform differences | [Capabilities](docs/capabilities.md) |
| Embedded network | [TwinDesk Network](network/README.md) |
| Multiple devices | [Multi-device guide](docs/multi-device.md) |
| Protocol | [Protocol reference](docs/protocol.md) |
| Upstream ports | [Source tracking](UPSTREAMS.md) |
| Version history | [Changelog](CHANGELOG.md) |

When contributing a fix through a [pull request](https://github.com/alexfoxtm/TwinDesk/pulls), include the build number, operating systems, device types, and steps that reproduce the problem. Use demonstration data for logs and screenshots.

## Credits and license

TwinDesk was created by [InukaAsith](https://github.com/InukaAsith/TwinDesk) and its contributors. This fork retains the project’s **GPL-3.0** license and third-party notices. See [LICENSE](LICENSE), [upstream tracking](UPSTREAMS.md), and the [original project](https://github.com/InukaAsith/TwinDesk).
