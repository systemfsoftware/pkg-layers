#!/usr/bin/env bash
set -euo pipefail

system="${1:?usage: sandbox-conformance.sh <system>}"

out() { nix build --no-link --print-out-paths ".#$1"; }
sandboxed="$(out "packages.${system}.pkg-layers")/bin/pkg-layers"
guard="$(out "packages.${system}.plans-only-guard")/bin/plans-only-guard"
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

plans_repo="$work/plans-repo"
mkdir -p "$plans_repo"
git init -q -b main "$plans_repo"
plans_commit() {
  git -C "$plans_repo" -c user.name=conformance -c user.email=conformance@example.invalid add -A .
  git -C "$plans_repo" -c user.name=conformance -c user.email=conformance@example.invalid commit -qm "$1" --allow-empty
  git -C "$plans_repo" rev-parse HEAD
}
base="$(plans_commit base)"
mkdir -p "$plans_repo/docs/plans"
printf '# plan\n' > "$plans_repo/docs/plans/1-plan.md"
plan="$(plans_commit plan)"
mkdir -p "$plans_repo/src"
printf 'pub fn f() {}\n' > "$plans_repo/src/lib.rs"
code="$(plans_commit code)"
plans_worktree="$work/plans-worktree"
git -C "$plans_repo" worktree add -q "$plans_worktree" HEAD

set +e
(cd "$plans_worktree" && "$guard" "$base" "$plan") > "$work/plans-plan.out" 2> "$work/plans-plan.err"
plans_rc=$?
set -e
[ "$plans_rc" -eq 1 ] || fail "a plan-only range in a linked worktree exited $plans_rc, want 1 ($(cat "$work/plans-plan.err"))"
grep -q 'a plan-only branch is not a PR' "$work/plans-plan.err" || fail "a plan-only range in a linked worktree did not report plan-only"

set +e
(cd "$plans_worktree" && "$guard" "$base" "$code") > "$work/plans-code.out" 2> "$work/plans-code.err"
plans_rc=$?
set -e
[ "$plans_rc" -eq 0 ] || fail "a mixed range in a linked worktree exited $plans_rc, want 0 ($(cat "$work/plans-code.err"))"

echo "sandbox conformance: ok ($system)"
