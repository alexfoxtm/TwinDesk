#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-build-contract.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/repo"
cd "$WORK/repo"
mkdir -p tools/build ios mac/scripts android stub
cp "$ROOT/tools/build/local-build.sh" tools/build/
cp "$ROOT/mac/scripts/fork-build.sh" mac/scripts/
printf '%s\n' 'CURRENT_PROJECT_VERSION = 168' > ios/ForkBuild.xcconfig
printf '#!/bin/bash\nexit 0\n' > stub/java
printf '#!/bin/bash\nexit "${FAIL_BUILD:-0}"\n' > android/gradlew
cp stub/java stub/go
chmod +x stub/java stub/go android/gradlew
git init -q
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture
head=$(git rev-parse HEAD)
git remote add origin https://github.com/alexfoxtm/TwinDesk
unset TWINDESK_COORDINATOR_REF TWINDESK_FORK_REF
export PATH="$WORK/repo/stub:$PATH" TWINDESK_COMPILE_SLOT="$WORK/slot" TWINDESK_COMPILE_WAIT_SECONDS=0
# The fork check holds on the default entrypoint too, not only with a coordinator ref.
git remote set-url origin https://github.com/InukaAsith/TwinDesk.git
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
git remote set-url origin https://git@github.com:alexfoxtm/TwinDesk.git
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
git remote set-url origin https://github.com/alexfoxtm/TwinDesk
tools/build/local-build.sh android "$head" --check
test ! -e "$TWINDESK_COMPILE_SLOT"
if tools/build/local-build.sh android 0000000000000000000000000000000000000000 --check; then exit 1; fi
mkdir "$TWINDESK_COMPILE_SLOT"
if tools/build/local-build.sh android "$head"; then exit 1; fi
rmdir "$TWINDESK_COMPILE_SLOT"
if FAIL_BUILD=11 tools/build/local-build.sh android "$head"; then exit 1; fi
test ! -e "$TWINDESK_COMPILE_SLOT"
tools/build/local-build.sh android "$head"
test ! -e "$TWINDESK_COMPILE_SLOT"
git update-ref refs/remotes/origin/main "$head"
git branch coordinator "$head"
export TWINDESK_COORDINATOR_REF=refs/heads/coordinator
tools/build/local-build.sh android "$head" --check
git remote set-url origin https://github.com/InukaAsith/TwinDesk.git
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
git remote remove origin
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
git remote add origin https://github.com/alexfoxtm/TwinDesk
later=$(git -c user.name=fixture -c user.email=fixture@example.invalid commit-tree HEAD^{tree} -p HEAD -m later)
git update-ref refs/heads/coordinator "$later"
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
git update-ref refs/heads/coordinator "$head"
git update-ref refs/fork-main "$later"
export TWINDESK_FORK_REF=refs/fork-main
if tools/build/local-build.sh android "$head" --check; then exit 1; fi
test ! -e "$TWINDESK_COMPILE_SLOT"
echo 'local build contract fixtures passed'
