# feat: plans-only-guard, a Rust check that refuses a plan-only branch

## Requirement

The owner wants the pre-push rule "a branch whose only change is `docs/plans/` is
not a PR" shipped once, as a Rust binary over this repository's Nix flake, and
consumed by every org repository. Owner rulings: the tool must be composable, so
it carries only the plans-only rule and none of the surrounding pre-push hook
(ancestry checks, branch exemptions, stdin protocol, other gates); and it is
written in Rust.

Today the rule exists as three hand-copied inline shell checks in consumer
repositories' `.husky/pre-push`, which use
`git diff --name-only --diff-filter=ACMR <base> <head>` and refuse when every path
starts with `docs/plans/`.

## Outcome

`nix run github:systemfsoftware/smol-tools#plans-only-guard -- <base> <head>`,
run inside a git checkout, exits:

- `1` with one stderr line naming the range when every path changed between
  `<base>` and `<head>` is under `docs/plans/`;
- `0` when any changed path is outside `docs/plans/`, or nothing changed;
- `2` on a usage error or a git failure (unknown revision, not a repository),
  with the cause on stderr. It fails closed: never `0` on an error.

A deletion or rename counts as a change. A rename moves a path out of or into
`docs/plans/`, so both sides of a rename count (no rename detection). A branch that
only deletes a plan is plan-only.

## Shape

- A Cargo workspace at the repository root with one crate at
  `crates/plans-only-guard`, laid out like `systemfsoftware/comment-checker`
  (root `Cargo.toml` workspace, `Cargo.lock`, `rust-toolchain.toml`, toolchain
  from `rust-overlay`, built with `makeRustPlatform` + `buildRustPackage`; read
  that repository's `flake.nix` and `Cargo.toml` before writing these).
- A pure core: a function from the list of changed paths to a verdict. The shell
  part reads `git diff --name-only --no-renames -z <base> <head>` and maps the
  exit. Git is the binary's only runtime dependency; the flake pins it.
- Flake outputs `packages.<system>.plans-only-guard` (sandboxed through
  `nix/sandbox.nix` with the checkout as its required working directory, as
  `pkg-layers` is) and `plans-only-guard-unwrapped`. `pkg-layers` stays the
  `default` package and stays TypeScript.
- The CI `Check` workflow runs the crate's tests through the flake build
  (`doCheck`).
- `AGENTS.md`/`README.md` gain one line naming the new tool and its contract.

## Tests (TEST-1: runtime behaviour the compiler cannot prove)

- Property test on the pure core: the verdict is "plan-only" exactly when the
  path list is non-empty and every path starts with `docs/plans/`. Catches a
  prefix bug (`docs/plansX`, `docs/plans` without slash) and the empty-diff case.
- Integration test against temporary git repositories for the exit table: plan
  added only (1), plan deleted only (1), plan plus code (0), code only (0), no
  change (0), plan renamed to code path (0), unknown revision (2), outside a
  repository (2).

## Done when

- `nix build .#plans-only-guard` and `nix flake check` pass on x86_64-linux, and
  the sandbox conformance workflow stays green.
- The binary, run on a scratch repository, gives exit 1, 0 and 2 on the three
  kinds of input above.
- The PR is pushed with CI green; the lane stops after pushing (EXEC-11).

## Does not count

- A shell script, or a Rust binary that wraps a shell script.
- Any pre-push stdin handling, branch-name logic, or ancestry check in the tool.
- Changing the consumer repositories; that is a follow-up once this merges.

## Facts verified

- smol-tools `main` is at `9a4c7c7`; PR #3 (`build/monorepo`, open, green) moves
  `pkg-layers` to `packages/pkg-layers`. This branch starts from `main`; whichever
  of the two merges second rebases `flake.nix`.
- comment-checker builds Rust with `rust-overlay` + `makeRustPlatform` +
  `buildRustPackage` (its `flake.nix` lines 6-69).
- smol-tools wraps each binary with `mkSandbox` from `nix/sandbox.nix`
  (`cwdMode = "required"` for `pkg-layers`).
