// 원고의 카드에 든 그림의 줄을 글자로 꺼낸다.
export const textOf = (cell) => cell.text ?? cell;
export const cardRows = (book, term) => {
  const found = book.chapter.sections.flatMap(({ blocks }) => blocks).find(({ card }) => card?.term === term);
  if (!found) throw new Error(`원고에 없음: 카드 ${term}`);
  return found.card.figure.diagram.rows.map(({ cells }) => cells.map(textOf));
};
