# 답을 묻는 명령이 실패하거나 할인이 예상과 다르면 멈춘다. 표의 한 줄은 확인한 뒤에만 출력한다.
row() { # <이름> <다이제스트> <예상 할인> <묻는 명령...>
  local answer
  answer=$("${@:4}") || return
  [ "$answer" = "$3" ] || { echo "$1: 할인 $answer, 예상 $3" >&2; return 1; }
  printf '%s\t%s\t%s\n' "$1" "${2:0:19}" "$answer"
}
