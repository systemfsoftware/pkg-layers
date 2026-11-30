{ pkgs }:
let
  inherit (pkgs) lib;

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
{ name, binary, cwdMode ? "required" }:
let
  requireCwd = cwdMode == "required";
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
if pkgs.stdenv.hostPlatform.isLinux then
  pkgs.writeShellScriptBin name ''
    ${cwdGuard name}
    ${lib.replaceStrings [ "parse" ] [ parseRoot ] linuxRoot}
    exec ${pkgs.bubblewrap}/bin/bwrap \
      --ro-bind /nix/store /nix/store \
      --dev /dev --proc /proc --tmpfs /tmp \
      --unshare-all --new-session --clearenv --die-with-parent \
      --setenv TMPDIR /tmp --setenv HOME /tmp \
      "''${binds[@]}" \
      -- ${binary} "''${final[@]}"
  ''
else if pkgs.stdenv.hostPlatform.isDarwin then
  pkgs.writeShellScriptBin name ''
    ${cwdGuard name}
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
