# Receipt: automatic installer target fails closed

- Branch: `t3/25d4369c`
- Base: `77b8ac40`
- Patch: `mac/installer-auto-target.patch` (applies to the release route `mac/fork-install.sh`)
- Test: `mac/test/fork-install-auto-target.js`

## Docs row

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Automatic phone target | An ambiguous or unreadable automatic target refuses before any copy or install | With no `--device`, a missing adb, a `getprop` answer that is unknown or empty, an emulator-only or TCP emulator serial, or more than one attached device each exit nonzero with no `ditto` and no `adb install`. Exactly one physical device is copied and installed on that serial | `mac/installer-auto-target.patch` · `mac/test/fork-install-auto-target.js` | shell (disposable checkout, ADB stubs) | existing |

## Run

    node mac/test/fork-install-auto-target.js              # patched:   exit 0
    node mac/test/fork-install-auto-target.js --unpatched  # unpatched: exit 1 (5 refusal cases fail)

Both were also run against a copy of the exact release route file: patched
exit 0, unpatched exit 1. `bash -n` passes on the patched script.
