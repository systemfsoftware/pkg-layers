# pkg-layers

A CLI that checks a pnpm workspace against a declarative package-layer map. It
reads `pkg-layers.json` and every workspace manifest, then refuses an edge that
crosses a forbidden layer boundary.

The tool is distributed as a Nix flake, not from npm. Full usage, rules and
install instructions arrive with the tool's pull request.
