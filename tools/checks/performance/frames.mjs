export function minimumFramesPerSecond(rows) {
  let minimum = Infinity;
  let windows = 0;
  let end = 0;
  for (let start = 0; start < rows.length; start++) {
    const limit = rows[start][0] + 1000;
    if (limit > rows.at(-1)[0]) break;
    while (end + 1 < rows.length && rows[end + 1][0] <= limit) end++;
    minimum = Math.min(minimum, end - start);
    windows++;
  }
  return { minimum: windows ? minimum : null, windows };
}
