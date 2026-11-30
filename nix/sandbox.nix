{ pkgs }:
let
  inherit (pkgs) lib;

  # Shell helpers shared by every Linux and Darwin wrapper. `name` prefixes each message.
  cwdGuard = name: ''
    safe_root() {
      home_real="$(cd "$HOME" 2>/dev/null && pwd -P)"
      case "$1" in
        "" | / | "$HOME" | "''${HOME%/}" | "$home_real" | "''${home_real%/}") return 1 ;;
        *[!A-Za-z0-9_/.-]*)
          echo "${name}: no read access for a root outside [A-Za-z0-9_/.-]: $1" >&2
          return 1
          ;;
      esac
      return 0
    }
    refuse_root() {
      echo "${name}: refusing to run: root '$1' is not a plain path in [A-Za-z0-9_/.-]" >&2
      exit 1
    }
    under() {
      case "$2" in
        "$1"/*) return 0 ;;
      esac
      return 1
    }
  '';

  parseRoot = ''
    args=("$@")
    root=""
    rewritten=()
    i=0
    n=$#
    while [ "$i" -lt "$n" ]; do
      a="''${args[$i]}"
      case "$a" in
        --root)
          root="''${args[$((i + 1))]-}"
          rewritten+=("--root" "__PKG_LAYERS_ROOT__")
          i=$((i + 2))
          ;;
        --root=*)
          root="''${a#--root=}"
          rewritten+=("--root=__PKG_LAYERS_ROOT__")
          i=$((i + 1))
          ;;
        *)
          rewritten+=("$a")
          i=$((i + 1))
          ;;
      esac
    done
    if [ -z "$root" ]; then root="$PWD"; fi
    real="$(cd "$root" 2>/dev/null && pwd -P)"
    final=()
    for a in "''${rewritten[@]}"; do final+=("''${a/__PKG_LAYERS_ROOT__/$real}"); done
  '';

  seatbelt = pkgs.writeText "pkg-layers.sb" ''
    (version 1)
    (deny default)
    (allow process-fork)
    (allow process-exec)
    (allow signal (target same-sandbox))
    (allow sysctl-read)
    (allow file-read-metadata)
    (allow mach-lookup
        (global-name "com.apple.system.notification_center")
        (global-name "com.apple.system.logger")
        (global-name "com.apple.distributed_notifications@Uv3")
        (global-name "com.apple.CoreServices.coreservicesd")
        (global-name "com.apple.FSEvents"))
    (allow file-read-data (literal "/"))
    (allow file-read*
        (subpath "/nix")
        (subpath "/usr/lib")
        (subpath "/usr/share")
        (subpath "/System")
        (subpath "/Library")
        (subpath "/private/etc")
        (subpath "/private/var/db/dyld")
        (subpath "/private/var/db/timezone"))
    (allow file-map-executable (subpath "/nix"))
    (allow file-read* (subpath "/dev/fd"))
    (allow file-read* file-write* file-ioctl
        (literal "/dev/tty")
        (regex #"^/dev/ttys[0-9]+$"))
    (allow file-read* file-write*
        (literal "/dev/null")
        (literal "/dev/zero")
        (literal "/dev/random")
        (literal "/dev/urandom"))
  '';
in
# Access settings, all off by default. Each is a per-output decision:
#   network   shares the host network namespace whole (no hostname filter is possible).
#   toolchain binds the Node and pnpm found on PATH, read-only, plus the Corepack cache. They must
#             sit under $RUNNER_TOOL_CACHE, $RUNNER_TEMP or the Nix store. Never combined with network.
#   ciFiles   binds $RUNNER_TEMP read-write and passes the GITHUB_* values the tool reads.
# The workspace (cwd) is always read-only. Linux only for the three settings.
{ name, binary, cwdMode ? "required", network ? false, toolchain ? false, ciFiles ? false }:
let
  inherit (pkgs.lib) optionalString;
  requireCwd = cwdMode == "required";
  cwdGuardText = cwdGuard name;
  onlyLinux = network || toolchain || ciFiles;
  checked =
    if network && toolchain then
      throw "${name}: network and toolchain cannot both be on; the toolchain runs with the host's paths and no network"
    else if pkgs.stdenv.hostPlatform.isDarwin && onlyLinux then
      throw "${name}: network, toolchain and ciFiles have no Darwin sandbox yet"
    else
      true;

  # Runs after `parse`, so `binds` and `final` exist. Sets netargs, setenvs and any extra binds.
  accessSetup = ''
    netargs=()
    setenvs=()
    ${optionalString network ''
      netargs=(--share-net)
      if [ -n "''${GITHUB_TOKEN-}" ]; then setenvs+=(--setenv GITHUB_TOKEN "$GITHUB_TOKEN"); fi
    ''}
    ${optionalString ciFiles ''
      if [ -z "''${RUNNER_TEMP-}" ]; then echo "${name}: ciFiles needs RUNNER_TEMP, which the runner sets" >&2; exit 1; fi
      safe_root "$RUNNER_TEMP" || refuse_root "$RUNNER_TEMP"
      binds+=(--bind "$RUNNER_TEMP" "$RUNNER_TEMP")
      for v in GITHUB_OUTPUT GITHUB_STEP_SUMMARY GITHUB_REPOSITORY GITHUB_SHA GITHUB_SERVER_URL GITHUB_RUN_ID; do
        if [ -n "''${!v-}" ]; then setenvs+=(--setenv "$v" "''${!v}"); fi
      done
    ''}
    ${optionalString toolchain ''
      resolve_tool() {
        found="$(command -v "$1" 2>/dev/null)" || found=""
        if [ -z "$found" ]; then echo "${name}: toolchain: $1 is not on PATH" >&2; exit 1; fi
        case "$found" in
          /nix/store/*) ;;
          *)
            if { [ -n "''${RUNNER_TOOL_CACHE-}" ] && under "$RUNNER_TOOL_CACHE" "$found"; } \
              || { [ -n "''${RUNNER_TEMP-}" ] && under "$RUNNER_TEMP" "$found"; }; then
              :
            else
              echo "${name}: toolchain: $1 resolves to $found, outside RUNNER_TOOL_CACHE, RUNNER_TEMP and the Nix store" >&2
              exit 1
            fi
            ;;
        esac
        resolved_dir="$(dirname "$found")"
      }
      resolve_tool node
      node_dir="$resolved_dir"
      resolve_tool pnpm
      pnpm_dir="$resolved_dir"
      corepack="''${COREPACK_HOME:-''${XDG_CACHE_HOME:-$HOME/.cache}/node/corepack}"
      if [ ! -d "$corepack" ]; then
        echo "${name}: toolchain: the Corepack cache $corepack is missing; pnpm must be installed before this step" >&2
        exit 1
      fi
      safe_root "$corepack" || refuse_root "$corepack"
      binds+=(--ro-bind "$node_dir" "$node_dir" --ro-bind "$pnpm_dir" "$pnpm_dir" --ro-bind "$corepack" "$corepack")
      if [ -n "''${RUNNER_TOOL_CACHE-}" ]; then
        safe_root "$RUNNER_TOOL_CACHE" || refuse_root "$RUNNER_TOOL_CACHE"
        binds+=(--ro-bind "$RUNNER_TOOL_CACHE" "$RUNNER_TOOL_CACHE")
      fi
      setenvs+=(--setenv COREPACK_HOME "$corepack" --setenv PATH "$node_dir:$pnpm_dir")
    ''}
  '';

  linuxRoot = if requireCwd then ''
    parse
    [ -n "$real" ] || refuse_root "$root"
    safe_root "$real" || refuse_root "$real"
    binds=(--ro-bind "$real" "$real" --chdir "$real")
  '' else ''
    parse
    binds=()
    if [ -n "$real" ] && safe_root "$real"; then binds=(--ro-bind "$real" "$real" --chdir "$real"); fi
  '';
  darwinRoot = if requireCwd then ''
    parse
    [ -n "$real" ] || refuse_root "$root"
    safe_root "$real" || refuse_root "$real"
    cwdRules=" (subpath \"$real\")"
  '' else ''
    parse
    cwdRules=""
    if [ -n "$real" ] && safe_root "$real"; then cwdRules=" (subpath \"$real\")"; fi
  '';
in
assert checked;
if pkgs.stdenv.hostPlatform.isLinux then
  pkgs.writeShellScriptBin name ''
    ${cwdGuardText}
    ${lib.replaceStrings [ "parse" ] [ parseRoot ] linuxRoot}
    ${accessSetup}
    exec ${pkgs.bubblewrap}/bin/bwrap \
      --ro-bind /nix/store /nix/store \
      --dev /dev --proc /proc --tmpfs /tmp \
      --unshare-all "''${netargs[@]}" --new-session --clearenv --die-with-parent \
      --setenv TMPDIR /tmp --setenv HOME /tmp \
      "''${setenvs[@]}" \
      "''${binds[@]}" \
      -- ${binary} "''${final[@]}"
  ''
else if pkgs.stdenv.hostPlatform.isDarwin then
  pkgs.writeShellScriptBin name ''
    ${cwdGuardText}
    ${lib.replaceStrings [ "parse" ] [ parseRoot ] darwinRoot}
    profile=$(cat ${seatbelt})
    [ -n "$cwdRules" ] && profile="$profile
    (allow file-read*$cwdRules)"
    err=$(mktemp "''${TMPDIR:-/tmp}/${name}.XXXXXX")
    trap 'rm -f "$err"' EXIT INT TERM
    /usr/bin/env -i /usr/bin/sandbox-exec -p "$profile" -- ${binary} "''${final[@]}" 2>"$err"
    status=$?
    grep -vF 'sandbox-exec is deprecated' "$err" >&2
    exit $status
  ''
else
  throw "${name}: no sandbox for ${pkgs.stdenv.hostPlatform.system}"
