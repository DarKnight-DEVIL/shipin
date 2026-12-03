#!/bin/sh
#
# Scratch-file test for .githooks/pre-commit.
#
# Creates throwaway files under apps/web/src/lib, stages them, runs the hook and
# checks the verdict, then removes them. Run it with a clean index:
#
#   sh scripts/test-pre-commit-hook.sh
#
# It exits non-zero when any case behaves unexpectedly.

set -u

cd "$(git rev-parse --show-toplevel)" || exit 1

if [ -n "$(git diff --cached --name-only)" ]; then
  echo "test-pre-commit: unstage your changes first; this script stages its own files." >&2
  exit 1
fi

hook=.githooks/pre-commit
dir=apps/web/src/lib
base="__precommit-$$"
failures=0

cleanup() {
  git reset -q -- "$dir" 2>/dev/null
  rm -f "$dir/$base"*
}
trap cleanup EXIT HUP INT TERM

# write <name> <line>: the file is the line plus a trailing newline.
write() {
  printf '%s\n' "$2" > "$dir/$1"
}

# expect <name> pass|fail <label>: run the hook on whatever is staged for the
# file (the caller stages it, so a partly staged case is not re-staged here) and
# report whether the verdict matches.
expect() {
  if sh "$hook" >/dev/null 2>&1; then
    verdict=pass
  else
    verdict=fail
  fi
  if [ "$verdict" = "$2" ]; then
    echo "ok   $3 (hook $verdict)"
  else
    echo "FAIL $3: expected $2, hook $verdict" >&2
    failures=$((failures + 1))
  fi
  git reset -q -- "$dir/$1"
  rm -f "$dir/$1"
}

echo "== formatted and unformatted files"
write "$base-1.ts" 'export const a = { b: 1 };'
git add -- "$dir/$base-1.ts"
expect "$base-1.ts" pass "formatted file"

write "$base-2.ts" 'export const a={b:1}'
git add -- "$dir/$base-2.ts"
expect "$base-2.ts" fail "unformatted file"

echo "== partly staged files (the blob decides)"
write "$base-3.ts" 'export const a = { b: 1 };'
git add -- "$dir/$base-3.ts"
write "$base-3.ts" 'export const a={b:1}'
expect "$base-3.ts" pass "formatted blob, unformatted working copy"

write "$base-4.ts" 'export const a={b:1}'
git add -- "$dir/$base-4.ts"
write "$base-4.ts" 'export const a = { b: 1 };'
expect "$base-4.ts" fail "unformatted blob, formatted working copy"

# The secret is assembled at runtime: written literally, this script would trip
# the hook's own tripwire when it is committed.
secret=abcd1234efgh
secret_line() {
  printf 'const k = "PAYPAL_APP_SECRET=%s";\n' "$secret"
}

echo "== secrets"
write "$base-5.ts" "$(secret_line)"
git add -- "$dir/$base-5.ts"
write "$base-5.ts" 'const k = 1;'
expect "$base-5.ts" fail "secret in the staged blob"

write "$base-6.ts" 'const k = 1;'
git add -- "$dir/$base-6.ts"
write "$base-6.ts" "$(secret_line)"
expect "$base-6.ts" pass "secret only in the working copy"

if [ "$failures" -ne 0 ]; then
  echo "test-pre-commit: $failures case(s) failed" >&2
  exit 1
fi

echo "test-pre-commit: all cases passed"
