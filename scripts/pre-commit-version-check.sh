#!/bin/bash
# Pre-commit hook: check version sync across all packages
# Install: cp scripts/pre-commit-version-check.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit

set -e

WEB=$(node -p "require('./package.json').version" 2>/dev/null || echo "N/A")
TS=$(node -p "require('./sdks/typescript/package.json').version" 2>/dev/null || echo "N/A")

if [ "$WEB" != "$TS" ]; then
  echo "❌ Version mismatch: web ($WEB) vs TypeScript SDK ($TS)"
  echo "Run: ./scripts/sync-package-metadata.sh"
  exit 1
fi

# Check the direct-bank count in package.json's description matches the manifest
# (live, not geo-blocked, not the cbe-new parser alias; see src/lib/bank-counts.ts).
DIRECT=$(node -p "require('./src/lib/manifest/banks.json').filter(b => b.status === 'live' && b.id !== 'cbe-new' && !b.geoBlocked).length" 2>/dev/null || echo "N/A")
if ! node -p "require('./package.json').description" 2>/dev/null | grep -q "$DIRECT banks and wallets checked directly"; then
  echo "⚠️ Direct bank count is now $DIRECT. Update package.json, composer.json and the SDK descriptions."
fi

echo "✅ Version sync OK ($WEB)"
