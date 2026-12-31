// 같아 보이는 글을 세 방법으로 견주고, 글자 수를 세 방법으로 센다.
const plain = (text) => text;
const nfc = (text) => text.normalize('NFC');
const folded = (text) => text.normalize('NFKC').trim().toLowerCase();
const PAIRS = [
  ['윈도우의 “한글”과 맥의 “한글”', '한글', '한글'.normalize('NFD')],
  ['반각 “123”과 전각 “１２３”', '123', '１２３'],
  ['“Kim”과 “kim”', 'Kim', 'kim'],
  ['“민수”와 뒤에 빈칸이 있는 “민수 ”', '민수', '민수 '],
  ['영어 “a”와 러시아어 “а”', 'a', '\u0430'],
];
export const T1 = () => PAIRS.map(([label, a, b]) => [label, ...[plain, nfc, folded].map((change) => (change(a) === change(b) ? '같음' : '다름'))]);

const seen = (text) => [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text)].length;
export const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
export const T2 = () => [['한글', '한글'], ['한글 (나눠 적음)', '한글'.normalize('NFD')], ['👍', '👍'], ['👨‍👩‍👧', FAMILY]]
  .map(([label, text]) => [label, seen(text), text.length, [...text].length].map(String));
