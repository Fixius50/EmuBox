#!/usr/bin/env bash
# ==============================================================================
#  EMUBOX - SCRIPT CENTRALIZADO DE COMPILACION Y EMPAQUETADO (SINGLE SOURCE OF TRUTH)
# ==============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMUBOX_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${EMUBOX_DIR}/installer/lib/architecture.sh"

VERBOSE="${VERBOSE:-0}"
for arg in "$@"; do
  case "$arg" in
    -v|--verbose)
      VERBOSE=1
      export VERBOSE=1
      ;;
  esac
done

if [[ "$EUID" -eq 0 ]]; then
  BUILD_USER="${SUDO_USER:-emubox}"
  [[ "$BUILD_USER" != root ]] || { echo 'Build must run as a non-root user.' >&2; exit 1; }
  exec runuser -u "$BUILD_USER" -- env VERBOSE="$VERBOSE" bash "$0" "$@"
fi

BUILD_ARCH="${BUILD_ARCH:-$(get_emubox_architecture)}"
[[ "$BUILD_ARCH" == "$(get_emubox_architecture)" && "$BUILD_ARCH" != unsupported ]] || {
  echo 'Native builds only: BUILD_ARCH must match this machine.' >&2
  exit 1
}
TARGET="${TARGET:-$(get_emubox_target "$BUILD_ARCH")}"
[[ "$TARGET" == "$(get_emubox_target "$BUILD_ARCH")" ]] || {
  echo 'TARGET must be the native Linux GNU target.' >&2
  exit 1
}

log_info() { echo ""; echo "[EmuBox Build] $1"; }
log_step() { echo "  -> $1"; }
log_ok() { echo "[OK] $1"; }
log_warn() { echo "[AVISO] $1"; }
log_error() { echo "[ERROR] $1" >&2; }

# Directorio de logs resiliente (permite ejecutar como usuario no-root)
LOG_DIR="${EMUBOX_LOG_DIR:-/var/log/emubox}"
if ! mkdir -p "${LOG_DIR}" 2>/dev/null || [[ ! -w "${LOG_DIR}" ]]; then
  LOG_DIR=$(mktemp -d "${TMPDIR:-/tmp}/emubox-build-XXXXXXXX")
fi
for LOG_NAME in npm-install.log npm-build.log cargo-build.log; do
  if [[ -e "$LOG_DIR/$LOG_NAME" && ! -w "$LOG_DIR/$LOG_NAME" ]]; then
    LOG_DIR=$(mktemp -d "${TMPDIR:-/tmp}/emubox-build-XXXXXXXX")
    break
  fi
done
log_step "Logs: $LOG_DIR"

cd "${EMUBOX_DIR}"

if [[ "$VERBOSE" -eq 1 ]]; then
  log_info "Iniciando proceso de compilacion de EmuBox (Modo Verbose)..."
else
  log_info "Iniciando proceso de compilacion de EmuBox..."
fi
log_step "BUILD_ARCH=${BUILD_ARCH} TARGET=${TARGET}"

# ------------------------------------------------------------------------------
# 1. Diagnostico del entorno Node.js
# ------------------------------------------------------------------------------
log_step "Verificando entorno Node.js y npm..."
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  log_error "Node.js o npm no estan instalados en el sistema."
  exit 1
fi

log_step "Node: $(node --version) | npm: $(npm --version)"

# ------------------------------------------------------------------------------
# 2. Instalacion de dependencias (npm ci / npm install)
# ------------------------------------------------------------------------------
log_step "Validando dependencias npm y cache..."
NPM_LOG="${LOG_DIR}/npm-install.log"
if [[ "$VERBOSE" -eq 1 ]]; then
  if ! node scripts/build-cache.mjs dependencies 2>&1 | tee "${NPM_LOG}"; then
    log_error "Fallo al validar/instalar dependencias npm."
    exit 1
  fi
else
  if ! node scripts/build-cache.mjs dependencies >"${NPM_LOG}" 2>&1; then
    tail -n 30 "${NPM_LOG}"
    exit 1
  fi
fi

log_ok "Dependencias npm preparadas."

# ------------------------------------------------------------------------------
# 4. Compilacion del frontend SolidJS
# ------------------------------------------------------------------------------
log_step "Compilando frontend SolidJS..."
BUILD_LOG="${LOG_DIR}/npm-build.log"
: > "${BUILD_LOG}"

if [[ "$VERBOSE" -eq 1 ]]; then
  if node scripts/build-cache.mjs frontend 2>&1 | tee -a "${BUILD_LOG}"; then
    log_ok "Frontend SolidJS compilado correctamente."
  else
    BUILD_STATUS=${PIPESTATUS[0]}
    log_error "La compilacion del frontend ha fallado (codigo ${BUILD_STATUS})."
    log_error "Log completo: ${BUILD_LOG}"
    exit "${BUILD_STATUS}"
  fi
else
  if node scripts/build-cache.mjs frontend >"${BUILD_LOG}" 2>&1; then
    log_ok "Frontend SolidJS compilado correctamente."
  else
    BUILD_STATUS=$?
    log_error "La compilacion del frontend ha fallado (codigo ${BUILD_STATUS})."
    log_error "Log completo: ${BUILD_LOG}"
    echo ""
    echo "Ultimas 40 lineas del error:"
    tail -n 40 "${BUILD_LOG}"
    exit "${BUILD_STATUS}"
  fi
fi

# ------------------------------------------------------------------------------
# 5. Compilacion del binario nativo Tauri (Release)
# ------------------------------------------------------------------------------
export PATH="${HOME}/.cargo/bin:/usr/local/bin:${PATH}"
if [[ -f "${HOME}/.cargo/env" ]]; then
  # shellcheck source=/dev/null
  . "${HOME}/.cargo/env"
fi

if ! command -v rustc >/dev/null 2>&1 || ! command -v cargo >/dev/null 2>&1; then
  log_error "El compilador Rust (rustc) o Cargo no estan disponibles en el PATH."
  exit 1
fi

# Asegurar iconos de la aplicacion para Tauri
if [[ ! -f "${EMUBOX_DIR}/src-tauri/icons/icon.png" ]] && [[ -f "${EMUBOX_DIR}/scripts/generate-icons.js" ]]; then
  log_step "Generando iconos nativos para Tauri..."
  node "${EMUBOX_DIR}/scripts/generate-icons.js" >/dev/null 2>&1 || true
fi

# Verificar que el frontend estatico existe antes de compilar Tauri
if [[ ! -f "${EMUBOX_DIR}/solid/dist/index.html" ]]; then
  log_error "No se encontro ${EMUBOX_DIR}/solid/dist/index.html. La compilacion del frontend es requerida antes de Tauri."
  exit 1
fi

mkdir -p "${EMUBOX_DIR}/bin"
log_step "Compilando adaptador de superficies vmwgfx para Cage..."
DRM_BUILD_FLAGS=()
read -r -a DRM_BUILD_FLAGS <<< "$(pkg-config --cflags --libs libdrm)"
if [[ "$VERBOSE" -eq 1 ]]; then
  log_step "Compilador C: ${CC:-cc} ${DRM_BUILD_FLAGS[*]}"
fi
"${CC:-cc}" -std=c11 -O2 -Wall -Wextra -Werror -fPIC -shared \
  -Wl,-z,relro,-z,now -Wl,--no-undefined \
  "${SCRIPT_DIR}/vmwgfx-compat.c" "${DRM_BUILD_FLAGS[@]}" \
  -o "${EMUBOX_DIR}/bin/libemubox-vmwgfx.so.next"
mv -f "${EMUBOX_DIR}/bin/libemubox-vmwgfx.so.next" "${EMUBOX_DIR}/bin/libemubox-vmwgfx.so"
TARGET_DIR=$(cargo metadata --manifest-path "${EMUBOX_DIR}/src-tauri/Cargo.toml" --no-deps --format-version 1 | node -e 'let data="";process.stdin.on("data",chunk=>data+=chunk);process.stdin.on("end",()=>console.log(JSON.parse(data).target_directory))')
TAURI_BINARY="${TARGET_DIR}/${TARGET}/release/emubox"
BUILD_CARGO_LOG="${LOG_DIR}/cargo-build.log"
: > "${BUILD_CARGO_LOG}"

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-$(nproc 2>/dev/null || echo 4)}"

if command -v sccache >/dev/null 2>&1 && [[ -z "${RUSTC_WRAPPER:-}" ]]; then
  export RUSTC_WRAPPER="sccache"
  export SCCACHE_DIR="${SCCACHE_DIR:-${HOME}/.cache/sccache}"
  mkdir -p "${SCCACHE_DIR}" 2>/dev/null || true
  log_step "Acelerador de compilacion sccache activado (${SCCACHE_DIR})."
  if [[ "$VERBOSE" -eq 1 ]]; then
    sccache --show-stats 2>/dev/null || true
  fi
fi

if ! grep -q 'fuse-ld=' "${HOME}/.cargo/config.toml" 2>/dev/null; then
  if command -v mold >/dev/null 2>&1 && [[ "$(uname -s)" == "Linux" ]]; then
    export RUSTFLAGS="-C link-arg=-fuse-ld=mold ${RUSTFLAGS:-}"
    log_step "Enlazador ultra rapido mold activado."
  elif command -v lld >/dev/null 2>&1 && [[ "$(uname -s)" == "Linux" ]]; then
    export RUSTFLAGS="-C link-arg=-fuse-ld=lld ${RUSTFLAGS:-}"
    log_step "Enlazador ultra rapido lld activado."
  fi
fi

log_step "Compilando EmuBox Tauri en modo produccion con frontend embebido..."

TAURI_EXTRA_ARGS=()
CARGO_EXTRA_ARGS=()
if [[ "$VERBOSE" -eq 1 ]]; then
  TAURI_EXTRA_ARGS+=("--verbose")
  CARGO_EXTRA_ARGS+=("--verbose")
fi

if [[ "$VERBOSE" -eq 1 ]]; then
  if npx tauri build --no-bundle --target "$TARGET" "${TAURI_EXTRA_ARGS[@]}" --config '{"build":{"beforeBuildCommand":""}}' 2>&1 | tee -a "${BUILD_CARGO_LOG}"; then
    log_ok "Binario nativo Tauri compilado exitosamente con frontend embebido (tauri build)."
  elif cargo build --release --target "$TARGET" --manifest-path "${EMUBOX_DIR}/src-tauri/Cargo.toml" "${CARGO_EXTRA_ARGS[@]}" 2>&1 | tee -a "${BUILD_CARGO_LOG}"; then
    log_ok "Binario nativo Tauri compilado exitosamente mediante Cargo release."
  else
    CARGO_STATUS=${PIPESTATUS[0]}
    log_error "La compilacion de Tauri ha fallado (codigo ${CARGO_STATUS})."
    log_error "Log completo: ${BUILD_CARGO_LOG}"
    exit "${CARGO_STATUS}"
  fi
  if command -v sccache >/dev/null 2>&1; then
    log_step "Estadisticas de aceleracion sccache:"
    sccache --show-stats 2>/dev/null || true
  fi
else
  # En modo estandar, mostrar lineas de progreso de Cargo en tiempo real y guardar en log
  if npx tauri build --no-bundle --target "$TARGET" --config '{"build":{"beforeBuildCommand":""}}' 2>&1 | tee -a "${BUILD_CARGO_LOG}"; then
    log_ok "Binario nativo Tauri compilado exitosamente con frontend embebido (tauri build)."
  elif cargo build --release --target "$TARGET" --manifest-path "${EMUBOX_DIR}/src-tauri/Cargo.toml" 2>&1 | tee -a "${BUILD_CARGO_LOG}"; then
    log_ok "Binario nativo Tauri compilado exitosamente mediante Cargo release."
  else
    CARGO_STATUS=${PIPESTATUS[0]}
    log_error "La compilacion de Tauri ha fallado (codigo ${CARGO_STATUS})."
    log_error "Log completo: ${BUILD_CARGO_LOG}"
    exit "${CARGO_STATUS}"
  fi
fi

# Copiar binario a ubicacion estable
validate_emubox_binary "$TAURI_BINARY" "$BUILD_ARCH"
install -m 0755 "$TAURI_BINARY" "${EMUBOX_DIR}/bin/emubox-linux-${BUILD_ARCH}"
install -m 0755 "$TAURI_BINARY" "${EMUBOX_DIR}/bin/emubox.next"
mv -f "${EMUBOX_DIR}/bin/emubox.next" "${EMUBOX_DIR}/bin/emubox"
log_ok "Binario instalado en ${EMUBOX_DIR}/bin/emubox."
if [[ "$VERBOSE" -eq 1 ]]; then
  log_step "Detalles del binario:"
  ls -lh "${EMUBOX_DIR}/bin/emubox" 2>/dev/null || true
fi
