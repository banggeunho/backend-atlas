set -euo pipefail
export LC_ALL=C
# 이 실행만 쓰는 폴더. 끝나면 지운다
tmp=$(mktemp -d /data/tmp/clicks.XXXXXX)
trap 'rm -rf "$tmp"' EXIT

# 클릭 번호만 남겨 정렬한다
cut -f1 ads.tsv |
  sort -S 1G -T "$tmp" \
    --batch-size=256 -o ads.ids
cut -f1 ours.tsv |
  sort -S 1G -T "$tmp" \
    --batch-size=256 -o ours.ids

# 광고 회사 파일에 두 번 이상 적힌 클릭
uniq -d ads.ids > dup.txt
# 우리 기록에 없는 클릭
uniq ads.ids |
  comm -13 ours.ids - > missing.txt
