#!/usr/bin/env bash
set -eu
env -i HOME="$HOME" PATH="$PATH" SYNTHETIC_PREVIEW=1 node_modules/.bin/tsx scripts/combined-local.mts &
api=$!
trap 'kill "$api" 2>/dev/null || true' EXIT
for attempt in {1..60}; do
  kill -0 "$api"
  if curl -fsS http://127.0.0.1:4102/api/auth/providers >/dev/null 2>&1; then
    NEXT_PUBLIC_SYNTHETIC_PREVIEW=1 NEXT_TELEMETRY_DISABLED=1 NEXT_DIST_DIR=.next-qa2 node_modules/.bin/next start apps/landing -p 3412
    exit
  fi
  sleep 1
done
exit 1
