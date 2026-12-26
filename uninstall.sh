#!/bin/bash
set -euo pipefail

INSTALL_DIR="${CODEX_SIDEBAR_INSTALL_DIR:-${HOME}/Library/Application Support/Codex Sidebar Enhancer}"
LAUNCHER_PATH="${HOME}/Applications/AIYOUcodex.app"
LEGACY_LAUNCHER_PATH="${HOME}/Applications/Codex Sidebar Enhancer.app"
LOGS_DIR="${HOME}/Library/Logs/CodexSidebarEnhancer"
PLIST_PATH="${HOME}/Library/LaunchAgents/com.yubowen.codex-sidebar-enhancer.plist"
LOGIN_PLIST_PATH="${HOME}/Library/LaunchAgents/com.yubowen.aiyoucodex-login.plist"
THEME_PLIST_PATH="${HOME}/Library/LaunchAgents/com.aiyoucodex.theme-runtime.plist"
RESET_PLIST_PATH="${HOME}/Library/LaunchAgents/com.yubowen.aiyoucodex-reset-monitor.plist"
SCREENSHOT_PLIST_PATH="${HOME}/Library/LaunchAgents/com.yubowen.aiyoucodex-screenshot-menu.plist"
LEGACY_PLIST_PATH="${HOME}/Library/LaunchAgents/com.yubowen.codex-conversation-preview.plist"
LEGACY_TASKBOARD_MARKER="${INSTALL_DIR}/.legacy-taskboard-disabled"

case "${INSTALL_DIR}" in
  "${HOME}/Library/Application Support/"*) ;;
  *) printf 'Uninstall refused unsafe path: %s\n' "${INSTALL_DIR}" >&2; exit 1 ;;
esac

if [[ "${CODEX_SIDEBAR_SKIP_LAUNCHCTL:-0}" != "1" ]]; then
  DOMAIN="gui/$(id -u)"
  launchctl bootout "${DOMAIN}" "${PLIST_PATH}" >/dev/null 2>&1 || true
  launchctl bootout "${DOMAIN}" "${LOGIN_PLIST_PATH}" >/dev/null 2>&1 || true
  launchctl bootout "${DOMAIN}" "${THEME_PLIST_PATH}" >/dev/null 2>&1 || true
  launchctl bootout "${DOMAIN}" "${RESET_PLIST_PATH}" >/dev/null 2>&1 || true
  launchctl bootout "${DOMAIN}" "${SCREENSHOT_PLIST_PATH}" >/dev/null 2>&1 || true
  launchctl bootout "${DOMAIN}" "${LEGACY_PLIST_PATH}" >/dev/null 2>&1 || true
  if [[ -f "${LEGACY_TASKBOARD_MARKER}" ]]; then
    while IFS= read -r LEGACY_LABEL; do
      [[ -n "${LEGACY_LABEL}" ]] || continue
      LEGACY_TASKBOARD_PLIST="${HOME}/Library/LaunchAgents/${LEGACY_LABEL}.plist"
      launchctl enable "${DOMAIN}/${LEGACY_LABEL}" >/dev/null 2>&1 || true
      if [[ -f "${LEGACY_TASKBOARD_PLIST}" ]]; then
        launchctl bootstrap "${DOMAIN}" "${LEGACY_TASKBOARD_PLIST}" >/dev/null 2>&1 || true
      fi
    done < "${LEGACY_TASKBOARD_MARKER}"
  fi
fi

# Remove only owned native handlers before removing their runtime. Preserve outputs/state.
HOOK_NODE="${CODEX_SIDEBAR_NODE:-}"
if [[ -z "${HOOK_NODE}" && -x "${INSTALL_DIR}/runtime/node/bin/node" ]]; then HOOK_NODE="${INSTALL_DIR}/runtime/node/bin/node"; fi
if [[ -z "${HOOK_NODE}" ]] && command -v node >/dev/null 2>&1; then HOOK_NODE="$(command -v node)"; fi
if [[ -n "${HOOK_NODE}" && -f "${INSTALL_DIR}/scripts/setup-efficiency-hooks.mjs" ]]; then
  "${HOOK_NODE}" "${INSTALL_DIR}/scripts/setup-efficiency-hooks.mjs" --remove --apply --config "${CODEX_HOME:-${HOME}/.codex}/hooks.json" \
    || printf 'Could not remove AIYOUCODEX hook handlers; review native /hooks.\n' >&2
fi
if [[ -n "${HOOK_NODE}" && -f "${INSTALL_DIR}/scripts/install-bundled-plugins.mjs" ]]; then
  "${HOOK_NODE}" "${INSTALL_DIR}/scripts/install-bundled-plugins.mjs" --remove \
    || printf 'Could not remove bundled plugin registration; review native Plugins.\n' >&2
fi

if [[ -n "${HOOK_NODE}" && -f "${INSTALL_DIR}/scripts/install-standard-skills.mjs" ]]; then
  "${HOOK_NODE}" "${INSTALL_DIR}/scripts/install-standard-skills.mjs" --uninstall \
    || printf 'Could not remove the 3D preview skill. Review ~/.agents/skills.\n' >&2
fi

for TARGET in \
  "${PLIST_PATH}" \
  "${RESET_PLIST_PATH}" \
  "${SCREENSHOT_PLIST_PATH}" \
  "${LOGIN_PLIST_PATH}" \
  "${THEME_PLIST_PATH}" \
  "${LEGACY_PLIST_PATH}" \
  "${LAUNCHER_PATH}" \
  "${LEGACY_LAUNCHER_PATH}" \
  "${INSTALL_DIR}" \
  "${LOGS_DIR}"; do
  if [[ -e "${TARGET}" ]]; then
    rm -rf "${TARGET}"
  fi
done

printf 'AIYOUcodex uninstalled.\n'
