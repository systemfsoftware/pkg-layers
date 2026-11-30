# Contributing

## Layout

This repository is a pnpm workspace of small CI tools. Each tool is a package
under `packages/` and ships as a sandboxed Nix flake output. Today it holds one
package, `packages/pkg-layers`.

| Path                   | What it is                                                    |
| ---------------------- | ------------------------------------------------------------- |
| `packages/pkg-layers/` | the checker: `src/` (the CLI, the `pkg-layers.json` schema, workspace discovery, the pure `decide`), `bin/` (the Bun entrypoint), `tests/` (fixture trees, property laws, the bin status test) |
| `nix/`                 | `sandbox.nix` (one `mkSandbox` with the per-output access settings) and the conformance probe |
| `scripts/`             | the conformance driver                                        |
| `repos/`               | the vendored constitution subtree, read-only                  |

## Setup

The tools are pnpm packages on Bun and Effect. Inside the dev shell, from the
repository root:

```bash
nix develop
pnpm install --frozen-lockfile
```

## Checks

```bash
pnpm check:local                       # every package's lint, typecheck and both test suites
pnpm --filter pkg-layers lint          # oxlint, per package (packages/pkg-layers/oxlint.config.ts)
pnpm --filter pkg-layers typecheck     # tsc --noEmit
pnpm --filter pkg-layers test          # fixture integration tests + property laws
pnpm --filter pkg-layers test:bin      # the documented exit statuses, spawning bun
nix flake check                        # builds the bundle and wrappers, runs the test derivation
```

`pnpm test:bin` needs `bun` on `PATH`.

## Nix packaging

`packages.pkg-layers-unwrapped` runs `bun build --target=bun` on the source and
execs nixpkgs Bun on the single output file, offline from the org pnpm store
(`pnpm-release-management.lib.mkPnpmConsumerStore`). `packages.pkg-layers` and
`default` wrap the launcher with `nix/sandbox.nix`. CI pushes both packages to
`nix.systemfsoftware.com` on `main`.

## Sandbox conformance

```bash
bash scripts/sandbox-conformance.sh x86_64-linux
```

It builds the probe and the shipped wrapper through the same `mkSandbox`, runs
the probe raw and sandboxed, and asserts no network, no host environment, no host
`$HOME`, and no writes outside `/tmp`. It also checks that an unsafe `--root` is
refused. On Ubuntu 24.04 and later, permit unprivileged user namespaces first:

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

## Commits

Conventional commits: `type(scope): subject`, no trailing period. Valid types
include `feat`, `fix`, `chore`, `build`, `ci`, `docs`, `test`, `refactor`. A
config-only change is not `feat` or `fix`.

## Doctrine

`repos/constitution/` is a git subtree of
`github.com/systemfsoftware/constitution`; update it with `git subtree pull`,
never by hand. `AGENTS.md`, `CLAUDE.md`, `README.md` and `subtrees.toml` are
Doctrine: editable, but never an input to a gate.
