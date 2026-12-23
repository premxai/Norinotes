#!/usr/bin/env bash
set -eu
export ALLOW_REAL_SUBMIT=false LOCAL_AUTH_SECRET="$(openssl rand -hex 32)"
stack() { docker compose -p "nori-auth-$$" -f scripts/auth-test.compose.yml "$@"; }
trap 'stack down -v' EXIT
stack up -d db mail
stack up -d --wait db
stack exec -T db psql -U postgres -v ON_ERROR_STOP=1 -c 'CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated;'
stack up -d auth
curl -fsS --retry 12 --retry-all-errors --retry-delay 1 "http://127.0.0.1:${LOCAL_AUTH_PORT:-59999}/health"
node --import tsx scripts/auth-integration.mts
