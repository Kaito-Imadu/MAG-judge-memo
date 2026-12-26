#!/usr/bin/env bash
# main に入った版のうち、タグの無いものに注釈付きタグ（v2.31.0 の形）を付けて push する。
# 公開が途中で取り消された版も次の公開で拾えるよう、v2.29.0 以降を毎回たどる。
set -euo pipefail

first=cdf57d7 # v2.29.0
retry_wait=${RETRY_WAIT:-10}
failed=0

# GitHub 側の一時的なエラーで拒否されることがあるため、1つずつ送り、間を置いてやり直す
push_tag() {
  local try
  for try in 1 2 3 4; do
    if git push origin "refs/tags/$1"; then return 0; fi
    if [ "$try" -lt 4 ]; then sleep $((retry_wait * try)); fi
  done
  return 1
}

while read -r commit; do
  tag="v$(git show "$commit:package.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')"
  if git rev-parse -q --verify "refs/tags/$tag" > /dev/null; then continue; fi
  git tag -a "$tag" "$commit" -m "$tag"
  if ! push_tag "$tag" < /dev/null; then
    echo "::error::$tag を push できませんでした"
    failed=1
  fi
done < <(git log --first-parent --reverse --format=%H "$first^..HEAD" -- package.json)

exit $failed
