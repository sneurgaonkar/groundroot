#!/usr/bin/env bash
# Installs Groundroot into your own Cloudflare account, or upgrades it.
#   curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash
# It downloads the newest release into ~/.groundroot and starts the installer
# there. Your keys and choices are kept in the same folder.
set -euo pipefail

say() { printf '\n>> %s\n' "$*"; }
stop() { printf '\n>> %s\n' "$*" >&2; exit 1; }

# All of it is in a function, so that half a download does nothing.
main() {
  local repo="sneurgaonkar/groundroot" home="${GROUNDROOT_HOME:-$HOME/.groundroot}" ref="${GROUNDROOT_REF:-}" kind="tags" new
  for tool in curl tar node npm; do
    command -v "$tool" >/dev/null 2>&1 || stop "This needs $tool, and it isn't here. Node and npm come together from https://nodejs.org. Install it, then run this again."
  done
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' || stop "This needs Node 22.12 or newer, and you have $(node --version). Get it from https://nodejs.org, then run this again."

  if [ -z "$ref" ]; then
    ref="$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=1" | node -e 'let text = ""; process.stdin.on("data", (part) => (text += part)).on("end", () => console.log(JSON.parse(text)[0]?.tag_name ?? ""))' 2>/dev/null)" || stop "GitHub didn't answer, so we don't know the newest version. Check your internet connection, then run this again."
    [[ "$ref" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || stop "There is no release to install yet. See https://github.com/$repo."
  elif [[ ! "$ref" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    kind="heads"
  fi

  mkdir -p "$home"
  chmod 700 "$home"
  new="$home/app.new"
  rm -rf "$new"
  mkdir "$new"
  say "Downloading Groundroot $ref."
  curl -fsSL "https://codeload.github.com/$repo/tar.gz/refs/$kind/$ref" | tar -xz -C "$new" --strip-components=1 || stop "The download didn't finish. Nothing was changed. Run this again."
  say "Getting its packages. This takes a minute or two."
  (cd "$new" && npm ci --include=dev --no-audit --no-fund --loglevel=error) || stop "The packages couldn't be installed. Nothing was changed. What npm said is above."
  rm -rf "$home/app"
  mv "$new" "$home/app"

  # When this script comes through a pipe, the keyboard is somewhere else.
  cd "$home/app"
  if [ -t 0 ] || [[ " $* " == *" --yes "* ]]; then GROUNDROOT_HOME="$home" node scripts/install.mjs "$@"
  elif (: </dev/tty) 2>/dev/null; then GROUNDROOT_HOME="$home" node scripts/install.mjs "$@" </dev/tty
  else stop "The installer has questions, and there is no keyboard here. Run it in a terminal, or add --yes."
  fi
}
main "$@"
