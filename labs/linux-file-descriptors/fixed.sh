#!/bin/sh
# 고친 코드에서 보내기 전과 보내는 도중에 끊는 경우를 확인한다. 첫 줄은 pipeline만 쓴 코드다.
. ./run.sh
run pipeline early 'pipeline만, 보내기 전'
run fixed early '고친 코드, 보내기 전'
run fixed cancel '고친 코드, 도중'
