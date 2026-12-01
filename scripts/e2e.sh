#!/bin/zsh
# Build the app, (re)start the local Worker so it serves that exact build, then run the browser tests.
# The Worker is left running afterwards on http://127.0.0.1:8787.
cd "${0:A:h}/.."
npm run build -w @trek/web > /dev/null || { echo "build failed"; exit 1; }
pkill -f "wrangler dev --port 8787" 2>/dev/null
sleep 1
(cd apps/worker && nohup npx wrangler dev --port 8787 > /tmp/trek-wrangler-dev.log 2>&1 &)
for i in {1..40}; do curl -sf http://127.0.0.1:8787/api/health > /dev/null && break; sleep 0.5; done
cd apps/web && npx playwright test "$@"
