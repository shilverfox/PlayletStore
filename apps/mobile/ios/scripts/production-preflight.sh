#!/bin/sh
set -eu
if [ "${CONFIGURATION:-}" != "Production" ]; then exit 0; fi
fail() { echo "error: Production boundary: $1" >&2; exit 1; }
[ "${FOUNDATION_INTERNAL_HOST:-}" = "NO" ] || fail "internal host must be NO"
[ "${INFOPLIST_FILE:-}" = "Boilerplate/Info.Production.plist" ] || fail "dedicated production plist required"
[ "${ENTRY_FILE:-}" = "index.production.js" ] || fail "dedicated production entry required"
[ -f "${SRCROOT}/../${ENTRY_FILE}" ] || fail "production entry missing"
[ -z "${SKIP_BUNDLING:-}" ] || fail "bundling cannot be skipped"
[ "${DEV:-false}" != "true" ] || fail "development JS forbidden"
case " ${GCC_PREPROCESSOR_DEFINITIONS:-} " in *" FOUNDATION_PRODUCTION=1 "*) ;; *) fail "production compile definition required";; esac
# App-owned internal sources are physically excluded. The Permissions Pod owns
# its mutually exclusive implementation through configure-host-variants.rb.
for name in FoundationDebug.mm FoundationScannerViewController.mm; do
  case " ${EXCLUDED_SOURCE_FILE_NAMES:-} " in *" $name "*) ;; *) fail "internal source exclusion missing";; esac
done
case " ${EXCLUDED_SOURCE_FILE_NAMES:-} " in *" FoundationDebugProduction.mm "*) fail "production bindings excluded";; esac
