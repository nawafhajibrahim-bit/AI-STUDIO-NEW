#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

# Ensure node/npm (including nvm) are available when launched from Desktop shortcut.
export NVM_DIR="${HOME}/.nvm"
if [ -s "${NVM_DIR}/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "${NVM_DIR}/nvm.sh"
fi

# Stop only local web services belonging to the application ports.
if command -v fuser >/dev/null 2>&1; then
  for port in 5391 4391; do
    fuser -k "${port}/tcp" >/dev/null 2>&1 || true
  done
fi

rm -f ai-studio.log ai-studio-error.log

# Open the browser automatically once the UI server is listening.
(
  for _ in $(seq 1 60); do
    if curl -fsS http://127.0.0.1:5391 >/dev/null 2>&1; then
      xdg-open http://127.0.0.1:5391 >/dev/null 2>&1 || true
      exit 0
    fi
    sleep 0.5
  done
) &

echo "=================================================="
echo "  AI Sign & Ad Studio (Ubuntu Local)"
echo "  UI:  http://127.0.0.1:5391"
echo "  API: http://127.0.0.1:4391"
echo "  أغلق هذه النافذة لإيقاف البرنامج."
echo "=================================================="
exec npm run dev
