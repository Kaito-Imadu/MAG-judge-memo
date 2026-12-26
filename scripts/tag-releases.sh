#!/usr/bin/env bash
# main に入った版のうち、タグの無いものに注釈付きタグ（v2.31.0 の形）を付けて push する。
# 公開が途中で取り消された版も次の公開で拾えるよう、v2.29.0 以降を毎回たどる。
set -euo pipefail

first=cdf57d7 # v2.29.0
new=()
while read -r commit; do
  tag="v$(git show "$commit:package.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')"
  if git rev-parse -q --verify "refs/tags/$tag" > /dev/null; then continue; fi
  git tag -a "$tag" "$commit" -m "$tag"
  new+=("refs/tags/$tag")
done < <(git log --first-parent --reverse --format=%H "$first^..HEAD" -- package.json)

if [ ${#new[@]} -eq 0 ]; then
  echo "新しいタグはありません"
else
  git push origin "${new[@]}"
fi
