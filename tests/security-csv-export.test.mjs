import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as XLSX from "xlsx";

// Exercise the actual existing download handler; no server or real member data.
async function exportedLog(reason) {
  const source = await readFile(new URL("../src/routes/_authenticated/soci.importar.tsx", import.meta.url), "utf8");
  const body = source.match(/  function downloadErrorLog\(\) \{([\s\S]*?)\n  \}\n\n  function reset/);
  assert(body, "Existing CSV download handler must remain connected");
  let captured;
  const context = {
    result: { skipped: [{ row: 2, reason, data: { name: "Synthetic, ñ\nMember", note: 'a"b' } }] },
    Blob,
    URL: { createObjectURL(blob) { captured = blob; return "blob:synthetic"; }, revokeObjectURL() {} },
    document: { createElement() { return { click() {} }; } },
  };
  // The added helper is loaded dynamically so this test also executes the
  // previous handler verbatim before the hardening patch is installed.
  if (source.includes('from "@/lib/security/csv"')) {
    Object.assign(context, await import("../src/lib/security/csv.ts"));
  }
  vm.runInNewContext(`(function(){${body[1]}})()`, context);
  return captured.text();
}

test("Existing member import CSV log neutralizes spreadsheet formulas and preserves UTF-8/quoting", async () => {
  for (const reason of ['=1+1', '+1+1', '-1+1', '@SUM(1,1)', '\t=1+1', '\r=1+1', '  =1+1', '\uFEFF=1+1']) {
    const csv = await exportedLog(reason);
    const wb = XLSX.read(csv, { type: "string", raw: true });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
    assert.equal(rows[1][1], "'" + reason, "Spreadsheet must receive an explicit literal cell");
    assert.equal(rows[1][2], JSON.stringify({ name: "Synthetic, ñ\nMember", note: 'a"b' }));
    assert.equal(wb.Sheets[wb.SheetNames[0]]["B2"].f, undefined);
  }
  const wb = XLSX.read(await exportedLog('Motivo "válido", línea\nsegunda'), { type: "string", raw: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  assert.equal(rows[1][1], 'Motivo "válido", línea\nsegunda');
});
