// apps-script/Code.gs 를 Node에서 돌리기 위한 아주 작은 구글 Apps Script 흉내 (테스트·로컬 확인용)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export function loadAppsScript(path = new URL('../apps-script/Code.gs', import.meta.url)) {
  const sheets = new Map();
  const makeSheet = (name) => {
    const data = [];
    return {
      name,
      data,
      appendRow(row) { data.push(row.slice()); },
      setFrozenRows() {},
      getDataRange() { return { getValues: () => data.map((r) => r.slice()) }; },
      getRange(r, c, nr, nc) {
        return {
          setValues(values) {
            for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) data[r - 1 + i][c - 1 + j] = values[i][j];
          },
        };
      },
    };
  };
  const ss = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets.set(n, s); return s; },
  };
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    JSON, Math, Date, String, Number, Object, Array, isFinite, Error,
  });
  vm.runInContext(readFileSync(path, 'utf8'), context);
  const parse = (out) => JSON.parse(out.text);
  return {
    sheets,
    // 시트 내용 (테스트에서 비교하기 쉽게 이 쪽 배열로 복사)
    rows: (name) => structuredClone(sheets.get(name).data),
    get: (params) => parse(context.doGet({ parameter: params })),
    post: (body) => parse(context.doPost({ postData: { contents: JSON.stringify(body) } })),
  };
}
