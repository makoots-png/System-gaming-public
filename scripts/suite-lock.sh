#!/bin/sh
# Serializes full local test suites on /tmp/sg-suite.lock so two full runs do not overlap on this box.
# Runs the command directly where flock is missing; otherwise prints one waiting line to stderr when
# the lock is held, waits with plain flock, and passes the wrapped command's exit code through.
set -eu

LOCK="${SG_SUITE_LOCK:-/tmp/sg-suite.lock}"
if [ "$#" -eq 0 ]; then
  echo "Usage: sh scripts/suite-lock.sh <command> [args...]" >&2
  exit 2
fi

if ! command -v flock >/dev/null 2>&1; then
  exec "$@"
fi

exec 9>>"$LOCK"
if ! flock -n 9; then
  echo "another full suite holds $LOCK; waiting" >&2
  flock 9
fi

set +e
"$@"
rc=$?
exit "$rc"
