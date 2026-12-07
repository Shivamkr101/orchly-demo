#!/bin/sh
# Vercel's "Ignored Build Step": exit 0 skips the build, exit 1 runs it.
# A push that changes only docs, tests, scripts, CI, the Docker packaging, the installer (packages/),
# the WordPress test harness or licences is skipped. scripts/codegen/ and
# scripts/db/migrate-on-deploy.mjs are the exceptions: the build runs them.
#
# A project that has never deployed has no previous commit to compare with, so it builds:
# skipping there would leave a fresh install with no deployment at all.
#
# A redeploy of the commit already deployed builds too (see below).
#
# Vercel clones shallowly, so after a push of many commits the last deployed
# one may not be in the clone. Without it there is nothing to compare, so build.
previous="$VERCEL_GIT_PREVIOUS_SHA"

if [ -z "$previous" ]; then
  echo "No earlier deployment to compare with; building."
  exit 1
fi

# Redeploying the deployed commit is deliberate, usually to pick up changed environment variables
# (the Status page tells self-hosters to redeploy after setting one), so it builds.
if [ "$previous" = "$(git rev-parse HEAD)" ]; then
  echo "Redeploying the same commit; building."
  exit 1
fi

if ! git cat-file -e "$previous^{commit}" 2>/dev/null; then
  echo "Last deployed commit $previous is not in the clone; building."
  exit 1
fi

if git diff --quiet "$previous" HEAD -- scripts/codegen scripts/db/migrate-on-deploy.mjs && git diff --quiet "$previous" HEAD -- . \
  ':(exclude)docs' ':(exclude)*.md' ':(exclude)**/__tests__/**' \
  ':(exclude)scripts' ':(exclude).github' ':(exclude)wordpress-plugin-dev' ':(exclude)LICENSE' ':(exclude)ee/LICENSE' \
  ':(exclude)Dockerfile' ':(exclude).dockerignore' ':(exclude)docker' ':(exclude)packages'; then
  echo "Only docs, tests, scripts, CI, Docker packaging, the installer, the WordPress test harness or licences changed; skipping the build."
  exit 0
fi
exit 1
