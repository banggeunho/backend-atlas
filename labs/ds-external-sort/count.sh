#!/bin/sh
# sort --compress-program으로 부른다. 줄이지 않고 그대로 옮기며 임시 파일마다 바이트를 적는다.
# 로그 하나에 함께 적으면 줄이 섞여 빠지므로 프로세스마다 따로 둔다.
mode=write; [ "$1" = -d ] && mode=read
exec dd bs=65536 2>"$COUNT_DIR/$mode.$$"
