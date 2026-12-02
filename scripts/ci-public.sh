#!/bin/sh
# Runs the unit and browser tests on GitHub's machines: sends the clean copy of the commit at HEAD
# (scripts/publish-clean.ts: no history, the owner's name and email out) to the public repository, where
# .github/workflows/ci.yml runs unit, unit-postgres and browser in six parts. Only what is committed is sent.
#
# Usage:
#   sh scripts/ci-public.sh        sends the copy as one commit on the public main; prints HEAD's commit id and tree id,
#                                  labeled. If the public main already holds this exact clean copy, exits 0 without pushing.
#   sh scripts/ci-public.sh rerun  same as above, and if the public main already holds this clean copy, creates an empty
#                                  `Copy of <tree>` commit and pushes so GitHub Actions starts a fresh run.
#   sh scripts/ci-public.sh tree   only prints the bare tree id of HEAD.
#
# Safety and concurrency:
#   - Refuses to reset or clean $pub unless `git -C "$pub" remote get-url origin` names System-gaming-public.
#   - Uses a mkdir lock at $pub/.git/ci-public.lock storing the owning pid; waits up to CI_PUBLIC_LOCK_WAIT_S seconds
#     (default 300), serializes stale-lock steals via $pub/.git/ci-public.lock.steal only when the stored pid is dead,
#     re-checks pid ownership before commit and before push, and removes the lock on exit only when this process owns it.
#   - On a non-fast-forward push rejection, fetches origin/main, resets hard to origin/main, recopies the clean copy
#     and commits again (up to 3 attempts); never rebases or pulls over an unpushed `Copy of` commit.
#
# The public commit's message names HEAD's tree (`Copy of <tree>`), so the pre-push hook (scripts/ci.ts, scripts/ci-run.ts,
# scripts/ci-plan.ts) matches the run to the pushed tree (including trees differing only by tests/e2e/shots/*.png).
# Push as usual after running this, or set CI_PUBLISH=1 on git push to have the hook call `ci-public.sh rerun` and wait.
# CI_PUBLIC_DIR is a clone of the public repository this session may push to (default ../system-gaming-public).
set -e

case "${1:-}" in
  '') mode=send ;;
  tree) mode=tree ;;
  rerun) mode=rerun ;;
  *)
    echo "Usage: sh scripts/ci-public.sh [tree|rerun]" >&2
    exit 1
    ;;
esac

commit=$(git rev-parse HEAD)
tree=$(git rev-parse "${commit}^{tree}")
if [ "$mode" = tree ]; then
  echo "$tree"
  exit 0
fi

print_ids() {
  echo "commit $commit  (push this id through the hook)"
  echo "tree   $tree  (the public copy is named after it)"
}

root=$(git rev-parse --show-toplevel)
pub="${CI_PUBLIC_DIR:-$root/../system-gaming-public}"
[ -d "$pub/.git" ] || { echo "No clone of the public repository at $pub (set CI_PUBLIC_DIR)" >&2; exit 1; }
origin_url=$(git -C "$pub" remote get-url origin 2>/dev/null || true)
case "$origin_url" in
  *System-gaming-public*) ;;
  *)
    echo "ci-public: refusing to use $pub; origin URL (${origin_url:-none}) does not name System-gaming-public" >&2
    exit 1
    ;;
esac

out=$(mktemp -d)
lock="$pub/.git/ci-public.lock"
steal="$lock.steal"
pidfile="$lock/pid"
have_lock=no
have_steal=no

cleanup() {
  rm -rf "$out"
  if [ "$have_steal" = yes ]; then
    rmdir "$steal" 2>/dev/null || rm -rf "$steal"
    have_steal=no
  fi
  if [ "$have_lock" = yes ]; then
    owner=$(cat "$pidfile" 2>/dev/null || true)
    if [ ! -f "$pidfile" ] || [ -z "$owner" ] || [ "$owner" = "$$" ]; then
      rm -rf "$lock"
    fi
    have_lock=no
  fi
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

(cd "$root" && bun scripts/publish-clean.ts "$out/copy") >&2

acquire_lock() {
  waited=0
  max_wait="${CI_PUBLIC_LOCK_WAIT_S:-300}"
  case "$max_wait" in
    ''|*[!0-9]*) max_wait=300 ;;
  esac
  while ! mkdir "$lock" 2>/dev/null; do
    holder=$(cat "$pidfile" 2>/dev/null || true)
    case "$holder" in
      ''|*[!0-9]*) ;;
      *)
        if ! kill -0 "$holder" 2>/dev/null; then
          if mkdir "$steal" 2>/dev/null; then
            have_steal=yes
            if [ "$(cat "$pidfile" 2>/dev/null || true)" = "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
              echo "ci-public: removing stale lock from dead pid $holder" >&2
              rm -rf "$lock"
            fi
            rmdir "$steal" 2>/dev/null || rm -rf "$steal"
            have_steal=no
            continue
          fi
        fi
        ;;
    esac
    if [ "$waited" -ge "$max_wait" ]; then
      echo "ci-public: timed out after ${max_wait}s waiting for lock $lock (held by pid ${holder:-unknown}); if no ci-public.sh is running or the holder died before writing a pid, clear it and any leftover $steal with: rm -rf \"$lock\" \"$steal\"" >&2
      exit 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  have_lock=yes
  printf '%s\n' "$$" > "$pidfile"
}

check_lock() {
  owner=$(cat "$pidfile" 2>/dev/null || true)
  if [ "$owner" != "$$" ]; then
    echo "ci-public: lost lock $lock before $1 (expected pid $$, found ${owner:-none})" >&2
    have_lock=no
    exit 1
  fi
}

acquire_lock

attempt=1
while [ "$attempt" -le 3 ]; do
  git -C "$pub" fetch -q origin main >&2
  git -C "$pub" reset -q --hard origin/main >&2
  git -C "$pub" clean -fdq >&2
  git -C "$pub" ls-files -z | (cd "$pub" && xargs -0 rm -f)
  cp -a "$out/copy/." "$pub/"
  git -C "$pub" add -A

  check_lock commit
  if git -C "$pub" diff --cached --quiet; then
    if [ "$mode" != rerun ]; then
      echo "The public copy already holds this tree (run sh scripts/ci-public.sh rerun to start a new run)" >&2
      print_ids
      exit 0
    fi
    git -C "$pub" -c user.name="Hunter Builder" -c user.email="hunter-builder@users.noreply.github.com" commit -q --allow-empty -m "Copy of $tree" >&2
  else
    git -C "$pub" -c user.name="Hunter Builder" -c user.email="hunter-builder@users.noreply.github.com" commit -q -m "Copy of $tree" >&2
  fi

  check_lock push
  push_err="$out/push.err"
  if git -C "$pub" push -q origin HEAD:main 2>"$push_err"; then
    print_ids
    exit 0
  fi

  err_text=$(cat "$push_err")
  printf '%s\n' "$err_text" >&2
  case "$err_text" in
    *non-fast-forward*|*"fetch first"*|*"[rejected]"*)
      if [ "$attempt" -lt 3 ]; then
        echo "ci-public: push was rejected (non-fast-forward), retrying ($attempt/3)..." >&2
        attempt=$((attempt + 1))
        continue
      fi
      ;;
  esac
  exit 1
done
