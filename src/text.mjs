const WIDE = /[\u1100-\u11ff\u2e80-\ud7a3\uf900-\ufaff\uff00-\uff60]/;

export const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const inline = (value) =>
  escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

export const textWidth = (value, size) =>
  [...String(value)].reduce((sum, c) => sum + (WIDE.test(c) ? 0.95 : 0.56) * size, 0);

const splitLong = (word, max, size) => {
  if (textWidth(word, size) <= max) return [word];
  const parts = [''];
  for (const c of word) {
    if (textWidth(parts.at(-1) + c, size) > max) parts.push('');
    parts[parts.length - 1] += c;
  }
  return parts;
};

export const wrap = (value, max, size) => {
  const words = String(value).split(/\s+/).filter(Boolean).flatMap((w) => splitLong(w, max, size));
  return words.reduce((lines, word) => {
    const joined = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textWidth(joined, size) <= max) return [...lines.slice(0, -1), joined];
    return [...lines, word];
  }, []);
};

// 꾸밈 표시를 뺀 글. 검색 결과와 공유 설명처럼 글자만 쓰는 곳에 쓴다.
export const plain = (value) => value.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');
