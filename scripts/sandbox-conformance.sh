#!/usr/bin/env bash
set -euo pipefail

system="${1:?usage: sandbox-conformance.sh <system>}"

out() { nix build --no-link --print-out-paths ".#$1"; }
sandboxed="$(out "packages.${system}.pkg-layers")/bin/pkg-layers"
probe_raw="$(out "checks.${system}.sandbox-probe-raw")/bin/sandbox-probe"
probe_boxed="$(out "checks.${system}.sandbox-probe")/bin/sandbox-probe"

fixtures="$(out "checks.${system}.fixtures")"
work="$(mktemp -d)"
canary="$(mktemp "${HOME:?HOME is unset}/pkg-layers.canary.XXXXXX")"
portfile="$work/port"
python3 - "$portfile" <<'PY' &
import socket, sys
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", 0))
s.listen(8)
with open(sys.argv[1], "w") as f:
    f.write(str(s.getsockname()[1]))
while True:
    conn, _ = s.accept()
    conn.close()
PY
listener=$!
cleanup() { kill "$listener" 2>/dev/null || true; rm -rf "$work"; rm -f "$canary"; }
trap cleanup EXIT
until [ -s "$portfile" ]; do sleep 0.1; done
port="$(cat "$portfile")"

cd "$work"
fail() { echo "sandbox conformance: FAIL: $*" >&2; exit 1; }
expect_line() {
  local out="$1" line="$2"
  grep -qxF "$line" <<<"$out" || fail "expected '$line' in: $(tr '\n' ' ' <<<"$out")"
}

control="$(SANDBOX_PROBE_SECRET=leak "$probe_raw" "$canary" "$port")"
expect_line "$control" NET_OK
expect_line "$control" CANARY_READ_OK
expect_line "$control" 'SECRET=[leak]'
expect_line "$control" CWD_WRITABLE
expect_line "$control" ETC_READ_OK
expect_line "$control" USR_READ_OK
expect_line "$control" TMPDIR_WRITABLE
rm -f .sandbox-probe-write "${TMPDIR:-/tmp}/.sandbox-probe-write"

boxed="$(SANDBOX_PROBE_SECRET=leak "$probe_boxed" "$canary" "$port")"
expect_line "$boxed" NET_DENIED
expect_line "$boxed" CANARY_READ_DENIED
expect_line "$boxed" 'SECRET=[]'
expect_line "$boxed" CWD_READONLY
expect_line "$boxed" USR_READ_DENIED
[ ! -e .sandbox-probe-write ] || fail "the sandbox wrote into the working directory"

if [ "$system" = "x86_64-linux" ] || [ "$system" = "aarch64-linux" ]; then
  expect_line "$control" PROC_READ_OK
  expect_line "$boxed" ETC_READ_DENIED
  expect_line "$boxed" PROC_READ_OK
fi

set +e
"$sandboxed" check --root "$fixtures/layered-tree" > clean.out 2> clean.err
clean_rc=$?
set -e
[ "$clean_rc" -eq 0 ] || fail "a passing fixture exited $clean_rc through the sandbox, want 0 ($(cat clean.err))"
grep -q 'no forbidden edge' clean.out || fail "a passing fixture did not print the pass summary"

set +e
"$sandboxed" check --root "$fixtures/forbidden-edge" > box.out 2> box.err
box_rc=$?
set -e
[ "$box_rc" -eq 1 ] || fail "a forbidden-edge fixture exited $box_rc through the sandbox, want 1"
grep -q 'ForbiddenEdge' box.err || fail "a forbidden-edge fixture did not report the finding"

unsafe="$work/a directory"
mkdir -p "$unsafe"
set +e
(cd "$unsafe" && "$sandboxed" check > "$work/unsafe.out" 2> "$work/unsafe.err")
unsafe_rc=$?
set -e
[ "$unsafe_rc" -ne 0 ] || fail "an unsafe root exited 0, want a refusal"
grep -q 'refusing to run' "$work/unsafe.err" || fail "an unsafe root did not print a refusal"

echo "sandbox conformance: ok ($system)"
