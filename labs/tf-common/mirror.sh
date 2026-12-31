#!/bin/sh
# 프로바이더를 labs/tf-common/.mirror에 받아 둔다. 네트워크가 필요한 것은 이때뿐이다.
cd "$(dirname "$0")" && mkdir -p .mirror
for folder in . time; do
  docker run --rm -v "$PWD:/w" -w "/w/$folder" hashicorp/terraform:1.17.3 providers mirror /w/.mirror
done
