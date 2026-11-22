#!/bin/sh
# Downloads the yt-dlp macOS binary into worker/bin/, then sets up worker/.venv (faster-whisper for English reels).
set -eu
cd "$(dirname "$0")"
mkdir -p bin
base=https://github.com/yt-dlp/yt-dlp/releases/latest/download
curl -fL --proto '=https' -o bin/yt-dlp_macos "$base/yt-dlp_macos"
curl -fsL --proto '=https' "$base/SHA2-256SUMS" | grep ' yt-dlp_macos$' | (cd bin && shasum -a 256 -c -)
mv bin/yt-dlp_macos bin/yt-dlp
chmod +x bin/yt-dlp
echo "yt-dlp $(bin/yt-dlp --version) installed in $(pwd)/bin"

[ -x .venv/bin/python ] || python3.12 -m venv .venv  # 3.10-3.13
.venv/bin/python -m pip install -q -r requirements.txt
# Both Whisper models download on first use into worker/models/: small.en (transcripts) and small (language check).
echo "Python environment ready in $(pwd)/.venv"
