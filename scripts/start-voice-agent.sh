#!/usr/bin/env bash
# Starts the LiveKit voice worker. It runs from the Voice_Agents repository next to this one
# (../Voice_Agents or ../Voice_Agents_Hackathon), so the citizen app and the voice agent share one
# codebase and one .env; the embedded voice_agents/ copy is only the fallback. VOICE_AGENTS_DIR overrides.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [ -z "${VOICE_AGENTS_DIR:-}" ]; then
    for dir in "$ROOT/../Voice_Agents" "$ROOT/../Voice_Agents_Hackathon" "$ROOT/voice_agents"; do
        if [ -f "$dir/voice/agent.py" ]; then
            VOICE_AGENTS_DIR="$dir"
            break
        fi
    done
fi
VA_DIR="$(cd "${VOICE_AGENTS_DIR:?no Voice_Agents checkout found}" && pwd)"

if [ -x "$VA_DIR/.venv/bin/python" ]; then
    PY="$VA_DIR/.venv/bin/python"
elif [ -x "$ROOT/voice_agents/.venv/bin/python" ]; then
    PY="$ROOT/voice_agents/.venv/bin/python"
else
    PY="$(command -v python3)"
fi

cd "$VA_DIR"
echo "Starting Voice_Agents LiveKit worker from $VA_DIR using: $PY"
exec "$PY" -m voice.agent dev
