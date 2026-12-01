#!/bin/bash
# tests/test-cms-webhook.sh
# Manual check of the Payload -> datum.net webhook (src/pages/api/webhooks/payload-content.ts).
# Signs requests exactly like the CMS does. The secret is read from the environment and never printed.
#
#   STRAPI_WEBHOOK_SECRET=... ./tests/test-cms-webhook.sh [slug]
#   WEBHOOK_URL=http://127.0.0.1:4321/api/webhooks/payload-content ./tests/test-cms-webhook.sh

set -u
WEBHOOK_URL="${WEBHOOK_URL:-http://127.0.0.1:4321/api/webhooks/payload-content}"
SECRET="${STRAPI_WEBHOOK_SECRET:-}"
SLUG="${1:-service-catalog}"

if [ -z "$SECRET" ]; then
  echo "STRAPI_WEBHOOK_SECRET is not set" >&2
  exit 1
fi

fail=0

sign() { # sign <timestamp> <body> [secret]
  printf '%s.%s' "$1" "$2" | openssl dgst -sha256 -hmac "${3:-$SECRET}" -hex | sed 's/^.* //'
}

check() { # check <name> <expected-status> <timestamp> <body> [signature-secret] [omit-headers]
  local name="$1" expected="$2" ts="$3" body="$4" key="${5:-$SECRET}" omit="${6:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X POST "$WEBHOOK_URL" -H 'Content-Type: application/json' -d "$body")
  if [ -z "$omit" ]; then
    args+=(-H "X-Datum-Timestamp: $ts" -H "X-Datum-Signature: sha256=$(sign "$ts" "$body" "$key")")
  fi
  local status
  status=$(curl "${args[@]}")
  if [ "$status" = "$expected" ]; then
    echo "PASS  $name ($status)"
  else
    echo "FAIL  $name (expected $expected, got $status)"
    fail=1
  fi
}

now=$(date +%s)
body="{\"event\":\"document.updated\",\"collection\":\"posts\",\"id\":1,\"slug\":\"$SLUG\"}"

check "valid post update"               200 "$now" "$body"
check "valid unpublish of a made-up slug" 200 "$now" '{"event":"document.unpublished","collection":"posts","id":99999,"slug":"no-such-article"}'
check "valid category change"           200 "$now" '{"event":"document.updated","collection":"categories","id":1,"slug":"open-source"}'
check "wrong secret"                    401 "$now" "$body" "not-the-secret"
check "stale timestamp (10 min old)"    401 "$((now - 600))" "$body"
check "missing signature headers"       401 "$now" "$body" "" omit
check "signed but not an event"         400 "$now" '{"hello":"world"}'
check "unsafe slug"                     400 "$now" '{"event":"document.updated","collection":"posts","id":1,"slug":"../../etc"}'

exit $fail
