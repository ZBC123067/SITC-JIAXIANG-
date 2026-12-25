/* What the administrator reads when a price sheet has a cell that the import cannot use. */

const place = ({ sheet, row }) => (sheet ? `工作表「${sheet}」` : "") + `第 ${row} 行`;
const problem = message => Object.assign(new Error(message), { status: 422 });
export const rowProblem = (where, message) => problem(`${place(where)}：${message}`);
export const laneProblem = ({ originCode, podCode }, message) => problem(`${originCode} → ${podCode} ${message}`);

// Destinations that no port list has. The other rows of the sheet can still be imported.
export function unreadNote(skipped = []) {
  if (!skipped.length) return "";
  const cells = skipped.slice(0, 20).map(item => `${place(item)}「${item.name}」`).join("、");
  return `${skipped.length} 处目的港未识别，没有读入：${cells}${skipped.length > 20 ? " 等" : ""}。请改用 SITC 的港口名称或代码，再重新选择文件。`;
}

// The import's own messages name a row or say what is wrong with the file. Any other error can hold
// cell contents, so the general message takes its place.
export const importMessage = (error, fallback) => error.status === 422 || error.statusCode ? error.message : fallback;
