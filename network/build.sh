#!/bin/bash
set -euo pipefail

invocation_dir="$PWD"
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$source_dir"
# Persistent cache: ios/Vendor can link into it; this is not scratch.
# Keep legacy cache locations intact, because older worktrees can still reference them.
if [[ "$(uname -s)" == Darwin ]]; then
    default_cache="$HOME/Library/Caches/TwinDesk/network"
else
    default_cache="${XDG_CACHE_HOME:-$HOME/.cache}/twindesk/network"
fi
cache_root="${TWINDESK_NETWORK_CACHE:-$default_cache}"
tags=ts_omit_logtail,ts_omit_portmapper
android_ndk_version=29.0.14206865

# Ignore per-user Go build overrides so each slice has its intended target and dependencies.
export GOENV=off GOFLAGS='' GOWORK=off GOTOOLCHAIN=local GOEXPERIMENT='' CGO_ENABLED=1 ZERO_AR_DATE=1
export GOAMD64=v1 GOARM64=v8.0
unset CGO_CFLAGS CGO_CPPFLAGS CGO_CXXFLAGS CGO_FFLAGS CGO_LDFLAGS

go_binary=""
# A GUI-launched build can have an executable Go for a different host architecture first on PATH.
while IFS= read -r candidate; do
    if go_version="$("$candidate" version 2>/dev/null)"; then
        go_binary="$candidate"
        break
    fi
done < <(type -aP go)
if [[ -z "$go_binary" ]]; then
    echo "Install a runnable Go toolchain (see network/go.mod) and put it on PATH." >&2
    exit 2
fi

usage() {
    echo "Usage: $0 ios | android <generated-output-directory> | mac <arm64|x64> <output-directory>" >&2
    exit 2
}

mode="${1:-}"
host_os="$(uname -s)"
hash_cmd=(shasum -a 256)
if ! command -v shasum >/dev/null 2>&1; then hash_cmd=(sha256sum); fi
case "$mode" in
    ios)
        [[ $# == 1 ]] || usage
        toolchain_id="$(xcodebuild -version)"
        ;;
    mac)
        [[ $# == 3 ]] || usage
        case "$2" in
            arm64) mac_arch=arm64; mac_target=arm64-apple-macos13.0 ;;
            x64) mac_arch=amd64; mac_target=x86_64-apple-macos13.0 ;;
            *) usage ;;
        esac
        mac_output="$3"
        [[ "$mac_output" == /* ]] || mac_output="$invocation_dir/$mac_output"
        toolchain_id="$(xcodebuild -version) $mac_target"
        ;;
    android)
        [[ $# == 2 ]] || usage
        android_output="$2"
        if [[ "$host_os" == MINGW* || "$host_os" == MSYS* ]]; then
            android_output="$(cygpath -u "$android_output")"
        fi
        [[ "$android_output" == /* ]] || android_output="$invocation_dir/$android_output"
        ndk="${ANDROID_NDK_HOME:-${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}/ndk/$android_ndk_version}"
        case "$host_os" in
            Darwin) toolchain="$ndk/toolchains/llvm/prebuilt/darwin-x86_64" ;;
            Linux) toolchain="$ndk/toolchains/llvm/prebuilt/linux-x86_64" ;;
            MINGW*|MSYS*) toolchain="$(cygpath -u "$ndk")/toolchains/llvm/prebuilt/windows-x86_64" ;;
            *) echo "Android network builds require macOS, Linux, or Git Bash on Windows." >&2; exit 2 ;;
        esac
        if [[ "$host_os" == MINGW* || "$host_os" == MSYS* ]]; then
            [[ -x "$toolchain/bin/clang.exe" ]] || { echo "Install Android NDK $android_ndk_version." >&2; exit 2; }
            android_clang="$(cygpath -m "$toolchain/bin/clang.exe")"
            clang_arm64="\"$android_clang\" --target=aarch64-linux-android29"
            clang_x64="\"$android_clang\" --target=x86_64-linux-android29"
            toolchain_id="$("$toolchain/bin/clang.exe" --version)"
        else
            if [[ ! -x "$toolchain/bin/aarch64-linux-android29-clang" ]]; then
                echo "Install Android NDK $android_ndk_version and set ANDROID_NDK_HOME or ANDROID_HOME." >&2
                exit 2
            fi
            clang_arm64="\"$toolchain/bin/aarch64-linux-android29-clang\""
            clang_x64="\"$toolchain/bin/x86_64-linux-android29-clang\""
            toolchain_id="$(cat "$ndk/source.properties"; "$toolchain/bin/clang" --version)"
        fi
        ;;
    *) usage ;;
esac

fingerprint() {
    {
        printf '%s\n' "$mode" "$go_version" "$toolchain_id"
        # Hash in batches, then sort the complete digest/path records independent of traversal order.
        find . -type f ! -name '*_test.go' \
            \( -name '*.go' -o -name '*.c' -o -name '*.h' -o -name module.modulemap \) \
            -exec "${hash_cmd[@]}" {} + | LC_ALL=C sort || return 1
        "${hash_cmd[@]}" build.sh go.mod go.sum
    } | "${hash_cmd[@]}" | cut -d ' ' -f 1
}

key="$(fingerprint)"
mkdir -p "$cache_root"
cache_root="$(cd "$cache_root" && pwd)"
cached="$cache_root/$key"

stage=""
link_stage=""
lock=""
lock_owner=""
claim=""
cleanup() {
    if [[ -n "$stage" ]]; then
        # Published already (the entry points into the stage): keep exactly its payload and drop
        # the rest, so an interrupt here can never leave the published entry dangling.
        local target="" keep=""
        if [[ -L "$cached" ]] && target=$(readlink "$cached") && [[ "$target" == "$stage"/* ]]; then
            keep=${target#"$stage"/}
            keep=${keep%%/*}
            find "$stage" -mindepth 1 -maxdepth 1 ! -name "$keep" -exec rm -rf {} + 2>/dev/null || true
        else
            rm -rf "$stage"
        fi
    fi
    [[ -z "$link_stage" ]] || rm -rf "$link_stage"
    # A claim is ours only while it holds our pid (or before the pid is written);
    # an interrupt must not drop another's.
    if [[ -n "$claim" ]]; then
        local claim_owner
        claim_owner=$(cat "$claim/owner" 2>/dev/null || true)
        if [[ -z "$claim_owner" || "${claim_owner%% *}" = "$$" ]]; then
            rm -rf "$claim"
        fi
    fi
    # Only the lock this process booked is removed; a waiting process leaves it alone.
    if [[ -n "$lock" && -n "$lock_owner" && "$(cat "$lock/owner" 2>/dev/null || true)" = "$lock_owner" ]]; then
        rm -rf "$lock"
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

replace_link() {
    if [[ "$host_os" == Darwin ]]; then
        mv -fh "$1" "$2"
    else
        mv -fT "$1" "$2"
    fi
}

build_slice() {
    local os="$1" arch="$2" compiler="$3" buildmode="$4" output="$5"
    mkdir -p "$(dirname "$output")"
    local package="${6:-./bridge}"
    GOOS="$os" GOARCH="$arch" CC="$compiler" \
        "$go_binary" build -mod=readonly -trimpath -buildvcs=false -tags "$tags" \
            -buildmode="$buildmode" -ldflags="-s -w" -o "$output" "$package"
    GOOS="$os" GOARCH="$arch" CC="$compiler" \
        "$go_binary" list -mod=readonly -deps -tags "$tags" \
            -f '{{with .Module}}{{if not .Main}}{{.Path}}{{"\t"}}{{.Version}}{{"\t"}}{{.Dir}}{{end}}{{end}}' \
            "$package" >> "$stage/modules"
}

apple_slice() {
    local sdk="$1" arch="$2" os="$3" target="$4" output="$5"
    local clang sysroot
    clang="$(xcrun --sdk "$sdk" --find clang)"
    sysroot="$(xcrun --sdk "$sdk" --show-sdk-path)"
    build_slice "$os" "$arch" "\"$clang\" -isysroot \"$sysroot\" -target $target" c-archive "$output"
}

notice_paths() {
    find "$1" -type f \( -name 'LICENSE*' -o -name 'LICENCE*' -o -name 'COPYING*' \
        -o -name 'NOTICE*' -o -name 'PATENTS*' \) -print | LC_ALL=C sort
}

write_notices() {
    printf 'TwinDesk embedded network dependencies\n\n'
    printf '%s\n\n' "$go_version"
    local goroot license
    goroot="$("$go_binary" env GOROOT)"
    license="$goroot/LICENSE"
    # Homebrew keeps the license one level above the toolchain's libexec directory.
    [[ -f "$license" ]] || license="$goroot/../LICENSE"
    cat "$license"
    if [[ -f "$goroot/PATENTS" ]]; then
        printf '\n\nPATENTS\n\n'
        cat "$goroot/PATENTS"
    fi
    if [[ -d "$goroot/src/vendor" ]]; then
        printf '\n\nGo toolchain vendored sources\n'
        while IFS= read -r notice; do
            printf '\n%s\n\n' "${notice#"$goroot/src/vendor/"}"
            cat "$notice"
        done < <(notice_paths "$goroot/src/vendor")
    fi
    LC_ALL=C sort -u "$stage/modules" | while IFS=$'\t' read -r module version dir; do
        [[ -n "$module" ]] || continue
        printf '\n\n%s %s\n' "$module" "$version"
        local found=false notice
        while IFS= read -r notice; do
            printf '\n%s\n\n' "${notice#"$dir/"}"
            cat "$notice"
            found=true
        done < <(notice_paths "$dir")
        if [[ "$found" == false ]]; then
            echo "Missing license notice for $module $version" >&2
            return 1
        fi
    done
}

if [[ ! -f "$cached/NetworkNotices.txt" ]]; then
    stage="$(mktemp -d "$cache_root/build.XXXXXX")"
    mkdir "$stage/output"
    if [[ "$mode" == ios ]]; then
        apple_slice iphoneos arm64 ios arm64-apple-ios16.0 "$stage/ios/libCTwinDeskNetwork.a"
        apple_slice iphonesimulator arm64 ios arm64-apple-ios16.0-simulator "$stage/sim-arm64/libCTwinDeskNetwork.a"
        apple_slice iphonesimulator amd64 ios x86_64-apple-ios16.0-simulator "$stage/sim-x86_64/libCTwinDeskNetwork.a"
        mkdir "$stage/sim"
        xcrun lipo -create "$stage"/sim-*/libCTwinDeskNetwork.a -output "$stage/sim/libCTwinDeskNetwork.a"
        xcodebuild -create-xcframework \
            -library "$stage/ios/libCTwinDeskNetwork.a" -headers "$source_dir/bridge/include" \
            -library "$stage/sim/libCTwinDeskNetwork.a" -headers "$source_dir/bridge/include" \
            -output "$stage/output/CTwinDeskNetwork.xcframework" >&2
    elif [[ "$mode" == mac ]]; then
        clang="$(xcrun --sdk macosx --find clang)"
        sysroot="$(xcrun --sdk macosx --show-sdk-path)"
        build_slice darwin "$mac_arch" "\"$clang\" -isysroot \"$sysroot\" -target $mac_target" exe "$stage/output/twindesk-network" ./cmd/desktop
    else
        build_slice android arm64 "$clang_arm64" c-shared \
            "$stage/lib/arm64-v8a/libtwindesk_network.so"
        build_slice android amd64 "$clang_x64" c-shared \
            "$stage/lib/x86_64/libtwindesk_network.so"
        for abi in arm64-v8a x86_64; do
            mkdir -p "$stage/output/jniLibs/$abi"
            mv "$stage/lib/$abi/libtwindesk_network.so" "$stage/output/jniLibs/$abi/"
        done
    fi
    "$go_binary" mod verify >&2
    write_notices > "$stage/output/NetworkNotices.txt"
    current_key="$(fingerprint)"
    if [[ "$current_key" != "$key" ]]; then
        echo "Embedded network sources changed during the build. Run the build again." >&2
        exit 1
    fi
    if [[ ! -f "$cached/NetworkNotices.txt" ]]; then
        if [[ "$host_os" == MINGW* || "$host_os" == MSYS* ]]; then
            mv -T "$stage/output" "$cached" || [[ -f "$cached/NetworkNotices.txt" ]]
        else
            # Never move over something that is not our own cache link: a file or a directory
            # there is not ours to replace, and a link that points outside the cache root is
            # not ours to trust (a later read would follow it).
            # One build per key at a time: repairing a dangling link is a check then an unlink, and
            # two builds racing it could remove an entry the other just published.
            # lock is set only once it is booked as ours (an owner line in it): a signal while
            # merely waiting must never let the cleanup remove the lock another publisher holds.
            lockdir="$cache_root/.lock.$key"
            tries=${TWINDESK_NETWORK_LOCK_WAIT:-60}
            # An abandoned lock is removed only from inside a claim directory: one claimer at a
            # time, and no new owner can appear while it exists (taking the lock needs the
            # directory removed first), so the owner is re-read under the claim and a lock taken
            # meanwhile is left alone. Two recoverers can no longer both treat it as theirs.
            # Liveness answers: 0 = alive, 1 = proven absent, 2 = unknown. Unknown keeps the
            # lock or claim and waits, because removing a live owner's lock is worse than
            # waiting.
            #
            # A pid is only a target when it is canonical (digits, no sign, no leading zero)
            # and inside pid_t's positive range. 0 and negative numbers address process
            # groups, and an id above the range can be truncated by kill to a different
            # process or group: none of them is ever handed to an observer.
            target_pid() {
                local pid="$1"
                [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
                (( ${#pid} < 10 )) && return 0
                (( ${#pid} == 10 )) || return 1
                # Exactly ten digits: it fits in 64-bit arithmetic, so this cannot wrap.
                (( 10#$pid <= 2147483647 ))
            }
            # The pid namespace this shell numbers processes in: "pid:[N]", "-" where the
            # platform has no pid namespaces (Darwin, Windows), "?" where it has them but
            # this shell cannot read its own. A pid only means something in the namespace
            # that wrote it: elsewhere the same number can be free or name another process.
            # Caller visibility is therefore required - owner and claim lines record their
            # namespace, and a mismatch, a missing record on a namespace platform, or an
            # unreadable own namespace keeps the lock instead of reclaiming it.
            # A read that fails or comes back empty is "?" (Unknown), never "": an empty
            # namespace must never be equal to a legacy line that has no namespace field.
            namespace_id() {
                local ns
                if [[ -e /proc/self/ns/pid ]]; then
                    ns="$(readlink /proc/self/ns/pid 2>/dev/null)" || ns=''
                    if [[ -n "$ns" ]]; then
                        printf '%s' "$ns"
                    else
                        printf '%s' '?'
                    fi
                elif [[ "$host_os" == Linux ]]; then
                    printf '%s' '?'
                else
                    printf '%s' '-'
                fi
            }
            # The namespace field of an owner or claim line; "" for a line written before
            # the field existed.
            line_namespace() {
                local pid token ns
                read -r pid token ns _ <<< "$1" || true
                printf '%s' "$ns"
            }
            same_namespace() {
                local theirs
                theirs="$(line_namespace "$1")"
                case "$ns_id" in
                    # Unknown: an unreadable own namespace proves nothing about a recorded
                    # one, and a legacy empty record is not a licence to reclaim.
                    ''|'?') return 1 ;;
                    # No pid namespaces on this platform: a legacy line (no field) is the
                    # only record that can apply here, besides an explicit "-".
                    '-') [[ -z "$theirs" || "$theirs" = '-' ]] ;;
                    # A namespace platform: only the exact recorded namespace matches; a
                    # legacy line with no record is not visible to the caller.
                    *) [[ -n "$theirs" && "$theirs" = "$ns_id" ]] ;;
                esac
            }
            ns_id="$(namespace_id)"
            # One observer, one typed answer. The probe must succeed, write nothing to stderr
            # and print exactly one line naming the same validated pid: "alive PID",
            # "absent PID" (ESRCH) or "denied PID" (EPERM), each ended by exactly one
            # newline and nothing else. Only an ESRCH for the exact target proves absence.
            # A launcher or runtime failure, a quiet or diagnostic exit, any stderr text,
            # extra output, a response for another pid, EPERM or any other errno is unknown:
            # a bare exit status is never absence, because a failed launcher shares exit 1
            # with ESRCH. The interpreter starts from a fixed minimal environment so a
            # user's PERL5OPT, PERL5LIB or locale cannot change the answer, and ESRCH/EPERM
            # are compared by Errno symbol, not by a platform number. The answer is kept in
            # a file and compared byte for byte: command substitution trims every trailing
            # newline, so a missing or a doubled one would read as the same one receipt.
            process_state() {
                local line="$1" pid err out status=0
                pid="${line%% *}"
                target_pid "$pid" || return 2
                same_namespace "$line" || return 2
                command -v perl >/dev/null 2>&1 || return 2
                err="$(mktemp "${TMPDIR:-/tmp}/twindesk-probe.XXXXXX")" || return 2
                out="$(mktemp "${TMPDIR:-/tmp}/twindesk-probe.XXXXXX")" || { rm -f "$err"; return 2; }
                env -i PATH="$PATH" LC_ALL=C perl -e '
                    use Errno qw(ESRCH EPERM);
                    my $pid = shift;
                    exit 64 unless defined $pid && $pid =~ /\A[1-9][0-9]*\z/ && $pid <= 2147483647;
                    if (kill 0, $pid) { print "alive $pid\n"; exit 0 }
                    if ($! == ESRCH) { print "absent $pid\n"; exit 0 }
                    if ($! == EPERM) { print "denied $pid\n"; exit 0 }
                    print "unknown $pid\n"; exit 0;
                ' "$pid" >"$out" 2>"$err" || status=$?
                if [[ "$status" -ne 0 || -s "$err" ]]; then
                    rm -f "$err" "$out"
                    return 2
                fi
                rm -f "$err"
                if printf 'alive %s\n' "$pid" | cmp -s - "$out"; then
                    rm -f "$out"
                    return 0
                fi
                if printf 'absent %s\n' "$pid" | cmp -s - "$out"; then
                    rm -f "$out"
                    return 1
                fi
                rm -f "$out"
                return 2
            }
            # read_owner FILE: prints the owner line; 0 = read (it may be empty), 1 = no file,
            # 2 = the file exists but cannot be read. A read error is never an empty owner.
            read_owner() {
                local text
                if text="$(cat "$1" 2>/dev/null)"; then
                    printf '%s' "$text"
                    return 0
                fi
                [[ -e "$1" ]] && return 2
                return 1
            }
            claim_stale() {
                local owner="$1" now="" read_state state
                claim="$lockdir/claim"
                if ! mkdir "$claim" 2>/dev/null; then
                    claim=""
                    return 1
                fi
                # A claim whose owner line did not land is not ours to act on: another
                # recoverer may have removed it between mkdir and this write.
                if ! printf '%s\n' "$$ claim ${ns_id}" > "$claim/owner" 2>/dev/null; then
                    claim=""
                    return 1
                fi
                # Re-read the owner under the claim. An unreadable owner file is unknown,
                # never an ownerless lock.
                if now=$(read_owner "$lockdir/owner"); then
                    read_state=0
                else
                    read_state=$?
                    now=""
                fi
                # An unbooked lock has no owner to protect; an owner we cannot read or
                # identify keeps the lock.
                state=1
                if [[ "$read_state" -eq 2 ]]; then
                    state=2
                elif [[ -n "$now" ]]; then
                    process_state "$now" && state=0 || state=$?
                fi
                if [[ "$read_state" -ne 2 && "$now" = "$owner" && "$state" -eq 1 ]]; then
                    rm -rf "$lockdir"
                else
                    rm -rf "$claim"
                fi
                claim=""
                return 0
            }
            for _ in $(seq 1 "$tries"); do
                if mkdir "$lockdir" 2>/dev/null; then
                    lock_owner="$$ ${RANDOM}${RANDOM} ${ns_id}"
                    # Book it only if the owner line is new: a process that created this
                    # directory just before it was reclaimed must not overwrite the owner
                    # that took it since. Unbooked, we keep waiting.
                    if ( set -o noclobber; printf '%s\n' "$lock_owner" > "$lockdir/owner" ) 2>/dev/null; then
                        lock="$lockdir"
                        break
                    fi
                fi
                # A lock without an owner was made but never booked (a kill in between), and
                # one whose process is proven gone is abandoned: either is taken after a short
                # grace. A live owner's is never touched, and an owner whose liveness cannot
                # be determined is waited for and then refused, not reclaimed.
                owner=""
                if owner=$(read_owner "$lockdir/owner"); then
                    :
                else
                    owner_state=$?
                    owner=""
                    # An owner file that exists but cannot be read is not ownerless: keep
                    # the lock and wait, exactly as for an unidentifiable owner.
                    if [[ "$owner_state" -eq 2 ]]; then
                        sleep 1
                        continue
                    fi
                fi
                if [[ -z "$owner" ]]; then
                    sleep 2
                else
                    owner_state=1
                    process_state "$owner" && owner_state=0 || owner_state=$?
                    if [[ "$owner_state" -ne 1 ]]; then
                        sleep 1
                        continue
                    fi
                fi
                if ! claim_stale "$owner"; then
                    # Another process is claiming: wait, or drop a claim whose owner is gone.
                    claimer=""
                    claimer_state=0
                    if claimer=$(read_owner "$lockdir/claim/owner"); then
                        :
                    else
                        claimer_state=$?
                        claimer=""
                    fi
                    if [[ "$claimer_state" -eq 2 ]]; then
                        # An unreadable claimer is unknown: keep the claim and wait.
                        sleep 1
                    elif [[ -z "$claimer" ]]; then
                        # A claimer killed between mkdir and its owner line leaves the claim
                        # unowned for ever; give it the lock's grace, then drop it only while
                        # it is still empty (rmdir fails once an owner line has appeared).
                        sleep 2
                        claimer=""
                        if claimer=$(read_owner "$lockdir/claim/owner"); then
                            [[ -n "$claimer" ]] || rmdir "$lockdir/claim" 2>/dev/null || true
                        elif [[ "$?" -eq 1 ]]; then
                            rmdir "$lockdir/claim" 2>/dev/null || true
                        else
                            sleep 1
                        fi
                    else
                        claimer_state=1
                        process_state "$claimer" && claimer_state=0 || claimer_state=$?
                        if [[ "$claimer_state" -eq 1 ]]; then
                            rm -rf "$lockdir/claim"
                        else
                            sleep 1
                        fi
                    fi
                fi
            done
            [[ -n "$lock" ]] || { echo "Another build holds $lockdir; try again, or use a clean TWINDESK_NETWORK_CACHE." >&2; exit 1; }
            if [[ -e "$cached" || -L "$cached" ]]; then
                if [[ ! -L "$cached" || "$(readlink "$cached")" != "$cache_root"/* ]]; then
                    echo "Refusing to use $cached: it is not this cache's link." >&2
                    exit 1
                fi
                # Our own link whose payload is gone (a killed build): remove the link only, so
                # the next build publishes again instead of failing for ever.
                [[ -e "$cached" ]] || rm -f "$cached"
            fi
            # Atomic no-replace publication: a link, never a move over an existing entry.
            if [[ "$host_os" == Darwin ]]; then
                publish=(ln -sh)
            else
                publish=(ln -sT)
            fi
            if "${publish[@]}" "$stage/output" "$cached"; then
                leftover="$stage"
                stage=""
                rm -rf "${leftover:?}"/{mac*,ios,sim*,lib,modules}
            else
                [[ -f "$cached/NetworkNotices.txt" ]] || exit 1
            fi
            # Only the lock this process booked is removed, as in cleanup.
            if [[ "$(cat "$lock/owner" 2>/dev/null || true)" = "$lock_owner" ]]; then
                rm -rf "$lock"
            fi
            lock=""
            lock_owner=""
        fi
    fi
fi

# A warm cache is used only when it holds this mode's payload: an entry half-removed by hand or by
# a kill fails early, with what to do, instead of copying nothing or a wrong slice.
if [[ -f "$cached/NetworkNotices.txt" ]]; then
    # Never read through a link that is not ours, warm or cold.
    if [[ -L "$cached" && "$(readlink "$cached")" != "$cache_root"/* ]]; then
        echo "Refusing to use $cached: it is not this cache's link." >&2
        exit 1
    fi
    # A directory that exists but holds nothing is not a payload either, and neither is a
    # directory wearing a binary's name: each is a regular, non-empty file, and the XCFramework
    # must have its metadata and both a device and a simulator slice.
    case "$mode" in
        ios) need="$cached/CTwinDeskNetwork.xcframework"
             archives=$(find "$need" -name '*.a' -type f -size +0 2>/dev/null)
             sim=$(printf '%s\n' "$archives" | grep -c 'simulator' || true)
             dev=$(printf '%s\n' "$archives" | grep 'ios-arm64' | grep -vc 'simulator' || true)
             if [[ -f "$need/Info.plist" ]] && [[ "$dev" -ge 1 && "$sim" -ge 1 ]]; then
                 ok="$need"
             else
                 ok=""
             fi ;;
        mac) need="$cached/twindesk-network"
             [[ -f "$need" && -s "$need" ]] && ok="$need" || ok="" ;;
        android) need="$cached/jniLibs"
             ok="$need"
             for abi in arm64-v8a x86_64; do
                 f="$need/$abi/libtwindesk_network.so"
                 [[ -f "$f" && -s "$f" ]] || ok=""
             done ;;
    esac
    if [[ -z "$ok" ]]; then
        echo "Cache $cached has no $mode payload; remove it, or set TWINDESK_NETWORK_CACHE to a clean directory." >&2
        exit 1
    fi
fi

if [[ "$mode" == ios ]]; then
    ios_output="$source_dir/../ios/Vendor"
    mkdir -p "$ios_output"
    link_stage="$(mktemp -d "$ios_output/embedded.XXXXXX")"
    ln -s "$cached/CTwinDeskNetwork.xcframework" "$link_stage/CTwinDeskNetwork.xcframework"
    replace_link "$link_stage/CTwinDeskNetwork.xcframework" "$ios_output/CTwinDeskNetwork.xcframework"
    cp "$cached/NetworkNotices.txt" "$ios_output/TwinDeskNetworkNotices.txt"
elif [[ "$mode" == mac ]]; then
    mkdir -p "$mac_output"
    cp "$cached/twindesk-network" "$mac_output/"
    cp "$cached/NetworkNotices.txt" "$mac_output/TwinDeskNetworkNotices.txt"
else
    mkdir -p "$android_output/assets"
    cp -R "$cached/jniLibs" "$android_output/"
    cp "$cached/NetworkNotices.txt" "$android_output/assets/TwinDeskNetworkNotices.txt"
fi
