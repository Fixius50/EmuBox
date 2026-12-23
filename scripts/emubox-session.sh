#!/usr/bin/env bash
# ==============================================================================
#  EMUBOX - SESSION MANAGER ADAPTATIVO CON AUTO-ACTUALIZACION EN MAIN
# ==============================================================================

set -euo pipefail

LOG_FILE="/var/log/emubox/session.log"
mkdir -p "$(dirname "${LOG_FILE}")" 2>/dev/null || true

# Redirigir trazas de arranque a session.log
exec > >(tee -a "${LOG_FILE}" 2>/dev/null || cat)
exec 2>&1

echo "======================================================================"
echo "[EmuBox Session] Iniciando gestor de sesión: $(date '+%Y-%m-%d %H:%M:%S')"
echo "======================================================================"

AUTO_UPDATE_ENABLED=1
if [[ "${EMUBOX_SKIP_AUTO_UPDATE:-0}" == "1" ]]; then
  AUTO_UPDATE_ENABLED=0
else
  SETTINGS_FILE="${EMUBOX_HOME:-/var/lib/emubox}/settings.json"
  [[ -f "$SETTINGS_FILE" ]] || SETTINGS_FILE="/etc/emubox/settings.json"
  if [[ -f "$SETTINGS_FILE" ]] && grep -Eq '"autoUpdate"[[:space:]]*:[[:space:]]*false' "$SETTINGS_FILE" 2>/dev/null; then
    AUTO_UPDATE_ENABLED=0
  fi
fi

if [[ "$AUTO_UPDATE_ENABLED" -eq 1 && -f /opt/emubox/scripts/update-emubox.sh ]]; then
  echo ""
  echo "======================================================================"
  echo "  EmuBox - Comprobando actualizaciones en la rama main..."
  echo "======================================================================"
  GITHUB_REACHABLE=0
  for _attempt in 1 2 3; do
    if curl -fsSI --connect-timeout 2 --max-time 4 https://github.com >/dev/null 2>&1; then
      GITHUB_REACHABLE=1
      break
    fi
    sleep 1
  done
  if [[ "$GITHUB_REACHABLE" -eq 1 ]]; then
    bash /opt/emubox/scripts/update-emubox.sh --auto-startup || true
  else
    echo "[EmuBox Session] Sin conexión a GitHub (modo offline); continuando con el arranque."
  fi
else
  echo "[EmuBox Session] Auto-actualización deshabilitada; iniciando EmuBox directamente."
fi

export EMUBOX_HOME="${EMUBOX_HOME:-/var/lib/emubox}"
exec bash /opt/emubox/scripts/run.sh "$@"
