#!/bin/sh
# 문제가 된 코드에서 다 받은 경우와 중간에 끊은 경우를 비교한다.
. ./run.sh
run pipe finish '다 받음'
run pipe cancel '중간에 끊음'
