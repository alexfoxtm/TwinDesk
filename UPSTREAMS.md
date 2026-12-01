# TwinDesk upstream ports

## Adopted changes

December 1, 2026. Source is [InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk), compared
from `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a` through `6f8b7ff44c34bfe9f92c083671d115149a1b28e0`.
The fork starts at `f247299c51f3c5e774dcad76f5d06ac9d010d0dd`.

| Upstream commit and author | Fork disposition |
| --- | --- |
| [679abc80aa33ab61ae137158e962e2d668fef81e](https://github.com/InukaAsith/TwinDesk/commit/679abc80aa33ab61ae137158e962e2d668fef81e), [@InukaAsith](https://github.com/InukaAsith), Linux ARM [#384](https://github.com/InukaAsith/TwinDesk/pull/384) by [@Spifey](https://github.com/Spifey) | Ported host-native x64 and arm64 packaging, CI, and system ADB on arm64. Both package jobs use the same APK from the x64 job. |
| [53bc39b500f17e9f3e88f57411ebd2afaaa72771](https://github.com/InukaAsith/TwinDesk/commit/53bc39b500f17e9f3e88f57411ebd2afaaa72771), [@InukaAsith](https://github.com/InukaAsith) | Adapted the wide card, screen tiles and active styling for the fork's single assignment per device. Kept Wake, Stop, Default, add-size selection and the existing host controls. Mac retains its per-stream Extend hold and scoped viewer controls. Skipped notification changes and the upstream stream model. |
| [6f8b7ff44c34bfe9f92c083671d115149a1b28e0](https://github.com/InukaAsith/TwinDesk/commit/6f8b7ff44c34bfe9f92c083671d115149a1b28e0), [@InukaAsith](https://github.com/InukaAsith) | Adapted viewer Mirror and mode availability to the fork's device-scoped Windows and Linux X11 streams. Kept the Wayland capture picker. Added Windows slot resizing and the single-object Mac resize action under the fork's display retirement paths. Skipped extra stream channels. |
