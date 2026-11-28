{
  description = "pkg-layers: check a pnpm workspace against a declarative package-layer map";

  nixConfig = {
    extra-substituters = "https://nix.systemfsoftware.com";
    extra-trusted-public-keys = "nix-cache-1:wXA8I4DayNW9q6enUyQA/P/nT38pGSTLt374t3gsn7M=";
    fallback = true;
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    importPnpmLock = {
      url = "github:Scrumplex/importPnpmLock.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    pnpm-release-management = {
      url = "github:systemfsoftware/pnpm-release-management/3da32f4fa6f01af0a9a0cdab5cc8eb5d134b2de3";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { self, nixpkgs, importPnpmLock, pnpm-release-management }:
    let
      lib = nixpkgs.lib;
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forEachSystem = f: lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

      mkSandbox = pkgs: import ./nix/sandbox.nix { inherit pkgs; };

      buildFor =
        pkgs:
        let
          ipl = importPnpmLock.legacyPackages.${pkgs.stdenv.hostPlatform.system};
          deps = import "${pnpm-release-management}/nix/lib/pnpm-store.nix" {
            inherit pkgs;
            pname = "pkg-layers";
            pnpm = pkgs.pnpm_12;
            src = ./.;
            inherit (ipl) iplConfigHook;
          };
          mitmReplay = import "${pnpm-release-management}/nix/lib/pnpm-mitm-replay.nix";
          bundleSrc = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              ./package.json
              ./pnpm-workspace.yaml
              ./pnpm-lock.yaml
              ./packages/pkg-layers/package.json
              ./packages/pkg-layers/tsconfig.json
              ./packages/pkg-layers/oxlint.config.ts
              ./packages/pkg-layers/bin
              ./packages/pkg-layers/src
            ];
          };
          testSrc = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              ./.gitignore
              ./package.json
              ./pnpm-workspace.yaml
              ./pnpm-lock.yaml
              ./packages/pkg-layers
            ];
          };
          mkNodeBuild =
            {
              pname,
              src,
              buildPhase,
              installPhase,
            }:
            pkgs.stdenvNoCC.mkDerivation {
              inherit pname src;
              version = "0.0.0";
              inherit (deps) mitmCache;
              prePnpmInstall = mitmReplay;
              nativeBuildInputs = [
                pkgs.pnpm_12
                pkgs.nodejs_26
                pkgs.bun
                ipl.iplConfigHook
              ];
              pnpm_config_manage_package_manager_versions = "false";
              buildPhase = ''
                runHook preBuild
                ${buildPhase}
                runHook postBuild
              '';
              inherit installPhase;
            };
          bundle = mkNodeBuild {
            pname = "pkg-layers-bundle";
            src = bundleSrc;
            buildPhase = ''
              bun build packages/pkg-layers/bin/pkg-layers.ts --target=bun --outfile=pkg-layers.js
            '';
            installPhase = ''
              runHook preInstall
              mkdir -p "$out/lib"
              cp pkg-layers.js "$out/lib/pkg-layers.js"
              runHook postInstall
            '';
          };
          tests = mkNodeBuild {
            pname = "pkg-layers-tests";
            src = testSrc;
            buildPhase = ''
              pnpm check:local
            '';
            installPhase = ''
              runHook preInstall
              mkdir -p "$out"
              runHook postInstall
            '';
          };
          unwrapped = pkgs.writeShellScriptBin "pkg-layers" ''
            exec ${pkgs.bun}/bin/bun ${bundle}/lib/pkg-layers.js "$@"
          '';
          sandboxed = mkSandbox pkgs {
            name = "pkg-layers";
            binary = "${unwrapped}/bin/pkg-layers";
            cwdMode = "required";
          };
          probeRaw = pkgs.writeShellScriptBin "sandbox-probe" (
            builtins.readFile ./nix/sandbox-probe.sh
          );
          probe = mkSandbox pkgs {
            name = "sandbox-probe";
            binary = "${probeRaw}/bin/sandbox-probe";
            cwdMode = "optional";
          };
          fixtures = pkgs.runCommand "pkg-layers-fixtures" { } ''
            mkdir -p "$out"
            cp -r ${./packages/pkg-layers/tests/__fixtures__}/. "$out"/
          '';
        in
        {
          pkg-layers-unwrapped = unwrapped;
          pkg-layers = sandboxed;
          inherit tests probeRaw probe fixtures;
        };
    in
    {
      packages = forEachSystem (
        pkgs:
        let
          built = buildFor pkgs;
        in
        {
          inherit (built) pkg-layers pkg-layers-unwrapped;
          default = built.pkg-layers;
        }
      );

      checks = forEachSystem (
        pkgs:
        let
          built = buildFor pkgs;
        in
        {
          inherit (built) tests fixtures;
          pkg-layers = built.pkg-layers;
          sandbox-probe = built.probe;
          sandbox-probe-raw = built.probeRaw;
        }
      );

      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.bun
            pkgs.nodejs_26
            pkgs.pnpm_12
            pkgs.oxlint
            pkgs.bubblewrap
          ];
        };
      });
    };
}
