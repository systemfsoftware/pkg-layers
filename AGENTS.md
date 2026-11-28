# AGENTS.md

`pkg-layers` is a policy checker for pnpm workspaces: an Effect CLI on Bun that
reads `pkg-layers.json` and every workspace manifest and refuses a forbidden
layer edge. It ships as this repository's Nix flake, sandboxed, not from npm.

## Standing Law

The org-wide `CODING_STANDARDS.md`, `REVIEW.md` and `GRADERS.md` live in
`repos/constitution/`; Routing says when to load each.

Startup: confirm the working directory and the active task.

## Routing

| Doc                                                                         | Trigger                                                    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `repos/constitution/CODING_STANDARDS.md` and `repos/constitution/REVIEW.md` | you plan, write, review or propose a test                  |
| `repos/constitution/GRADERS.md`                                             | you build or change a check (a lint rule, CI job, hook)    |
| `repos/constitution/WORKING.md`                                             | how every agent in an org repository works                 |

## Surface Classes

| Surface       | Examples                                                        | Rule                                                                   |
| ------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Evaluator** | `nix/sandbox.nix`, `scripts/sandbox-conformance.sh`, `.github/` | Own commit; the gate is observed red before and green after.           |
| **Doctrine**  | this file, `CLAUDE.md`, `README.md`, `repos/constitution/`      | Editable, but never an input to a gate.                                |
| **Editable**  | `src/`, `tests/`, `bin/`, `flake.nix`, `package.json`           | Edit freely.                                                           |

## Rules — Must Hold At Done

| ID        | Rule                                                                                                                          | Gate                       |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `PKG-S1`  | The config is data, not code: layers, forbidden edges and package assignments come only from `pkg-layers.json`.               | `review`                   |
| `PKG-S2`  | No workspace path or package name is hard-coded; members come from `pnpm-workspace.yaml` or the root `workspaces`.            | `review`                   |
| `PKG-S3`  | The shipped package is a sandbox launcher; `pkg-layers-unwrapped` is the raw launcher. One `mkSandbox` builds both and the probe. | `nix flake check`; conformance |
| `PKG-S4`  | A judged edge (`dependencies`, `optionalDependencies`, `peerDependencies`) that crosses a forbidden pair fails; `devDependencies` never fail. | `pnpm test` |
| `PKG-D1`  | Behaviour implemented and exercised: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:bin` and `nix flake check` pass after the last edit. | `pnpm check:local`; `nix flake check` |
| `PKG-C1`  | `type(scope): subject` with no trailing period; config-only changes are not `feat` or `fix`.                                  | `commitlint`               |

## Verification Commands

```bash
pnpm check:local   # lint, typecheck, unit + bin tests
nix flake check    # builds the bundle, the wrappers, the probes; runs the tests
bash scripts/sandbox-conformance.sh "$(nix eval --raw --impure --expr builtins.currentSystem)"
```

## Directory Map

| Path        | What it holds                                                        |
| ----------- | -------------------------------------------------------------------- |
| `src/`      | CLI, the schema, workspace discovery and the pure `decide`           |
| `bin/`      | the Bun entrypoint                                                   |
| `tests/`    | fixture-tree integration tests, the bin status test and property laws |
| `nix/`      | the sandbox builder and the conformance probe                        |
| `scripts/`  | the conformance driver                                               |
| `.github/`  | CI: check, sandbox conformance, Nix cache push                       |
| `repos/`    | the vendored constitution subtree, read-only                         |
