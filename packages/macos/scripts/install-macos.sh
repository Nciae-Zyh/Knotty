#!/usr/bin/env bash
set -euo pipefail

# Knotty Native macOS Installer & App Bundle Builder
# Usage:
#   ./packages/macos/scripts/install-macos.sh
#   ./packages/macos/scripts/install-macos.sh --bundle-only /tmp/knotty-bundle
#   ./packages/macos/scripts/install-macos.sh --bundle-only /tmp/knotty-bundle --skip-node-build

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MACOS_PKG_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$MACOS_PKG_DIR/../.." && pwd)"

BUNDLE_ONLY_DIR=""
SKIP_NODE_BUILD=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bundle-only)
      if [[ $# -lt 2 ]]; then
        echo "Error: --bundle-only requires an output directory" >&2
        exit 2
      fi
      BUNDLE_ONLY_DIR="$2"
      shift 2
      ;;
    --skip-node-build)
      SKIP_NODE_BUILD=1
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Usage: install-macos.sh [--bundle-only <dir>] [--skip-node-build]

Options:
  --bundle-only <dir>  Build & sign <dir>/Knotty.app without installing to /Applications,
                       ~/.knotty/install.json, or ~/.local/bin/.
  --skip-node-build    Skip running `pnpm build` for Node packages.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

resolve_node_bin() {
  if [[ -n "${KNOTTY_NODE_BIN:-}" && -x "${KNOTTY_NODE_BIN}" ]]; then
    echo "$KNOTTY_NODE_BIN"
    return 0
  fi
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for candidate in \
    /opt/homebrew/bin/node \
    /usr/local/bin/node \
    "$HOME/.volta/bin/node" \
    "$HOME/.fnm/current/bin/node"; do
    if [[ -x "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  if [[ -d "$HOME/.nvm/versions/node" ]]; then
    local latest
    latest="$(ls -1d "$HOME/.nvm/versions/node"/*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)"
    if [[ -n "$latest" && -x "$latest" ]]; then
      echo "$latest"
      return 0
    fi
  fi
  return 1
}

NODE_BIN="$(resolve_node_bin || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "Error: Node.js binary not found. Please install Node.js 20+ or set KNOTTY_NODE_BIN." >&2
  exit 1
fi

echo "==> Knotty macOS Builder"
echo "    Repo root : $REPO_ROOT"
echo "    Node bin  : $NODE_BIN"

# 1. Build Node monorepo (@knotty/shared, @knotty/daemon, @knotty/mcp-server)
if [[ "$SKIP_NODE_BUILD" -eq 0 ]]; then
  echo "==> Building Node monorepo (pnpm build)..."
  if command -v pnpm >/dev/null 2>&1; then
    (cd "$REPO_ROOT" && pnpm build)
  else
    echo "Error: pnpm not found in PATH." >&2
    exit 1
  fi
else
  echo "==> Skipping Node build (--skip-node-build)"
fi

if [[ ! -f "$REPO_ROOT/packages/daemon/dist/cli.js" ]]; then
  echo "Error: $REPO_ROOT/packages/daemon/dist/cli.js not found. Run pnpm build first." >&2
  exit 1
fi
if [[ ! -f "$REPO_ROOT/packages/mcp-server/dist/cli.js" ]]; then
  echo "Error: $REPO_ROOT/packages/mcp-server/dist/cli.js not found. Run pnpm build first." >&2
  exit 1
fi

# 2. Build Release Native macOS Swift Binary
echo "==> Building Knotty native macOS release binary (swift build -c release)..."
(cd "$MACOS_PKG_DIR" && swift build -c release)

RELEASE_BIN="$MACOS_PKG_DIR/.build/release/Knotty"
if [[ ! -x "$RELEASE_BIN" ]]; then
  RELEASE_BIN="$(cd "$MACOS_PKG_DIR" && swift build -c release --show-bin-path)/Knotty"
fi
if [[ ! -x "$RELEASE_BIN" ]]; then
  echo "Error: Built Knotty executable not found at $RELEASE_BIN" >&2
  exit 1
fi

# 3. Assemble Knotty.app Bundle
STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/knotty-app-stage.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

APP_BUNDLE="$STAGE_DIR/Knotty.app"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

cp "$RELEASE_BIN" "$APP_BUNDLE/Contents/MacOS/Knotty"
chmod +x "$APP_BUNDLE/Contents/MacOS/Knotty"

echo "==> Generating Retina AppIcon.icns..."
swift "$SCRIPT_DIR/generate-icon.swift" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Knotty</string>
  <key>CFBundleExecutable</key>
  <string>Knotty</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.knotty.macos</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Knotty</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>KnottyRepoPath</key>
  <string>${REPO_ROOT}</string>
  <key>KnottyNodePath</key>
  <string>${NODE_BIN}</string>
</dict>
</plist>
EOF

echo "==> Ad-hoc code signing Knotty.app..."
codesign --force --deep --sign - "$APP_BUNDLE"

# 4. Bundle-only Dry-Run Mode
if [[ -n "$BUNDLE_ONLY_DIR" ]]; then
  mkdir -p "$BUNDLE_ONLY_DIR"
  DEST_APP="$BUNDLE_ONLY_DIR/Knotty.app"
  rm -rf "$DEST_APP"
  ditto "$APP_BUNDLE" "$DEST_APP"
  echo "==> Bundle-only build complete!"
  echo "    App bundle : $DEST_APP"
  echo "    Binary size: $(du -h "$DEST_APP/Contents/MacOS/Knotty" | awk '{print $1}')"
  codesign --verify --deep --strict "$DEST_APP" && echo "    Signature  : valid (ad-hoc)"
  exit 0
fi

# 5. Full Local Install (/Applications or ~/Applications + ~/.knotty/install.json + ~/.local/bin wrappers)
if [[ -w "/Applications" ]]; then
  INSTALL_DIR="/Applications"
else
  INSTALL_DIR="$HOME/Applications"
  mkdir -p "$INSTALL_DIR"
fi

INSTALLED_APP="$INSTALL_DIR/Knotty.app"
echo "==> Installing Knotty.app to $INSTALLED_APP..."
rm -rf "$INSTALLED_APP"
ditto "$APP_BUNDLE" "$INSTALLED_APP"

# Write ~/.knotty/install.json
mkdir -p "$HOME/.knotty"
"$NODE_BIN" -e '
const fs = require("fs");
const [outPath, repoPath, nodePath, appPath] = process.argv.slice(1);
fs.writeFileSync(outPath, JSON.stringify({ repoPath, nodePath, appPath }, null, 2) + "\n", "utf8");
' "$HOME/.knotty/install.json" "$REPO_ROOT" "$NODE_BIN" "$INSTALLED_APP"

# Install CLI wrappers in ~/.local/bin
mkdir -p "$HOME/.local/bin"

cat > "$HOME/.local/bin/knotty-mcp" <<EOF
#!/usr/bin/env bash
set -euo pipefail
exec "${NODE_BIN}" "${REPO_ROOT}/packages/mcp-server/dist/cli.js" "\$@"
EOF
chmod +x "$HOME/.local/bin/knotty-mcp"

cat > "$HOME/.local/bin/knotty-daemon" <<EOF
#!/usr/bin/env bash
set -euo pipefail
exec "${NODE_BIN}" "${REPO_ROOT}/packages/daemon/dist/cli.js" "\$@"
EOF
chmod +x "$HOME/.local/bin/knotty-daemon"

# Install/update global Antigravity Desktop & CLI skill when ~/.gemini/config exists
AGY_SKILL_SRC="$REPO_ROOT/skills/knotty/SKILL.md"
AGY_SKILL_DST=""
if [[ -d "$HOME/.gemini/config" && -f "$AGY_SKILL_SRC" ]]; then
  mkdir -p "$HOME/.gemini/config/skills/knotty"
  cp "$AGY_SKILL_SRC" "$HOME/.gemini/config/skills/knotty/SKILL.md"
  AGY_SKILL_DST="$HOME/.gemini/config/skills/knotty/SKILL.md"
fi

echo ""
echo "✅ Knotty native macOS app installed successfully!"
echo "   App Bundle    : $INSTALLED_APP"
echo "   Install Meta  : $HOME/.knotty/install.json"
echo "   CLI Wrappers  : $HOME/.local/bin/knotty-mcp, $HOME/.local/bin/knotty-daemon"
if [[ -n "$AGY_SKILL_DST" ]]; then
  echo "   Agy Skill     : $AGY_SKILL_DST"
fi
echo ""
echo "Launch with: open \"$INSTALLED_APP\""
