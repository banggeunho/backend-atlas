// coreutils 9.7 src/sort.c의 merge()가 임시 파일을 만드는 순서를 크기만으로 따라간다.
export const gnuTemps = (runs, nmerge) => {
  let files = [...runs];
  const written = runs.length > 1 ? [...runs] : [];
  let rounds = 0;
  let peak = runs.length > 1 ? runs.reduce((a, b) => a + b, 0) : 0;
  const all = peak;
  const join = (list) => { const sum = list.reduce((a, b) => a + b, 0); written.push(sum); peak = Math.max(peak, all + sum); return sum; };
  while (files.length > nmerge) {
    const out = [];
    let at = 0;
    while (files.length - at >= nmerge) { out.push(join(files.slice(at, at + nmerge))); at += nmerge; }
    const slots = nmerge - (out.length % nmerge);
    const rest = files.length - at;
    if (slots < rest) { const n = rest - slots + 1; out.push(join(files.slice(at, at + n))); at += n; }
    files = [...out, ...files.slice(at)];
    rounds += 1;
  }
  // peak: 중간 묶음을 거의 다 썼을 때까지 옛 묶음이 남아 있다고 놓은 임시 공간의 최댓값
  return { peak, files: written.length, bytes: written.reduce((a, b) => a + b, 0), passes: files.length > 1 ? rounds + 1 : 0 };
};
