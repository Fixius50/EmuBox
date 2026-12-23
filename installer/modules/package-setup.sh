#!/usr/bin/env bash
# ==============================================================================
#  EMUBOX MODULE - PACKAGE DEPENDENCIES
# ==============================================================================

set -euo pipefail

for arg in "$@"; do
  case "$arg" in
    -v|--verbose)
      export VERBOSE=1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/logging.sh
. "${SCRIPT_DIR}/lib/logging.sh"
# shellcheck source=lib/packages.sh
. "${SCRIPT_DIR}/lib/packages.sh"

REQUIRED_PACKAGES=(
  "sudo"
  "cage"
  "wlr-randr"
  "gtk3"
  "webkit2gtk-4.1"
  "foot"
  "pipewire"
  "pipewire-pulse"
  "wireplumber"
  "rtkit"
  "dosfstools"
  "e2fsprogs"
  "mesa"
  "libdrm"
  "mesa-utils"
  "xdg-user-dirs"
  "libevdev"
  "python-pip"
)

log_step "Comprobando e instalando paquetes necesarios..."
install_packages_if_missing "${REQUIRED_PACKAGES[@]}"
install_packages_if_missing libarchive cabextract innoextract unshield bubblewrap util-linux
if [[ "$(uname -m)" == x86_64 ]]; then
  if pacman -Si wine >/dev/null 2>&1; then
    install_packages_if_missing wine
  else
    log_warn "Paquete wine omitido: habilita [multilib] en /etc/pacman.conf si deseas ejecutar juegos de Windows."
  fi
fi
install_optional_packages gamescope vulkan-tools qbittorrent-nox
install_optional_packages libretro-snes9x libretro-mupen64plus-next libretro-genesis-plus-gx mgba-qt ppsspp gamemode mangohud
