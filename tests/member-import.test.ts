import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  previewMembers,
  guessMapping,
  excludeExisting,
  parseMemberFile,
} from "../src/lib/member-import.ts";

const csv = (data: string) => parseMemberFile(new TextEncoder().encode(data).buffer);
const review = (data: string) => {
  const file = csv("Nombre completo,DNI,Fecha de nacimiento,Vencimiento,Correo\n" + data);
  return previewMembers(
    file,
    Object.fromEntries(file.headers.map((h) => [h, guessMapping(h)])),
    "2026-12-01",
  );
};
test("preflight preserves accents and original expiry and excludes placeholders, minors, stale and duplicate records", () => {
  const result = review(
    [
      "Elena Díaz,0042-A,01/12/2008,2027-01-02,ana@example.test",
      "Elena Díaz,00 42a,1995-02-13,2027-01-02,",
      "Mia Rossi,FF2,02/12/2008,01/01/2027,",
      "Elle Rose,BB2,1900-01-01,01/01/2027,",
      "DM Demo,FF3,,01/01/2027,",
      "Ian Test,FF4,1999-02-29,01/01/2027,",
      "Eva Test,FF5,1999-02-28,,",
      "Ros Dac,FF6,1999-02-28,2026-11-30,",
      "Alba Test,FF7,1998-02-28,2026-12-01,",
    ].join("\n"),
  );
  const checked = excludeExisting(result, ["FF7"]);
  assert.equal(checked.accepted.length, 1);
  assert.deepEqual(checked.accepted[0].payload, {
    first_name: "Elena",
    last_name: "Díaz",
    dni_number: "0042A",
    birth_date: "2008-12-01",
    expires_at: "2027-01-02",
    email: "ana@example.test",
  });
  assert.deepEqual(
    checked.skipped.map((v) => v.row),
    [3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.match(checked.skipped[0].reason, /duplicado/);
  assert.match(checked.skipped.at(-1)!.reason, /club/);
});
test("Excel dates and identifiers preserve formatting without guessing a century", () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Nome completo", "DNI", "Nascita", "Scadenza"],
    ["Dario Villa", 123, 36526, 47484],
  ]);
  sheet.B2.z = "0000000";
  sheet.C2.z = sheet.D2.z = "dd/mm/yyyy";
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Soci");
  const file = parseMemberFile(XLSX.write(book, { type: "array", bookType: "xlsx" }));
  const result = previewMembers(
    file,
    Object.fromEntries(file.headers.map((h) => [h, guessMapping(h)])),
    "2026-01-01",
  );
  assert.equal(result.accepted[0].payload.birth_date, "2000-01-01");
  assert.equal(result.accepted[0].payload.dni_number, "0000123");
  assert.equal(review("Ana Rosa,C42,01/04/89,01/01/2030,").accepted.length, 0);
  sheet.B2.f = "1+1";
  assert.throws(
    () => parseMemberFile(XLSX.write(book, { type: "array", bookType: "xlsx" })),
    /fórmulas/,
  );
});
test("missing and duplicate column assignments are blocked before writes", () => {
  const file = csv("A,B\nana,ana");
  assert.throws(() => previewMembers(file, { A: "full_name", B: "dni_number" }), /vencimiento/);
  assert.throws(() => previewMembers(file, { A: "dni_number", B: "dni_number" }), /una sola vez/);
  assert.throws(() => csv("A,A\na,b"), /único/);
  assert.throws(() => csv("__proto__,Nombre\na,b"), /único/);
});

test("Windows CSV, UTF-8 and Excel Unicode CSV preserve accented identifiers and headers", () => {
  const value = "Nombre;Apellidos;Dirección;DNI\r\nLucía;Peña;Cádiz;00012A";
  const le = Buffer.from("\ufeff" + value, "utf16le");
  for (const data of [
    Buffer.from(value, "utf8"),
    Buffer.from("\ufeff" + value, "utf8"),
    Buffer.from(value, "latin1"),
    le,
    Buffer.from(le).swap16(),
  ]) {
    const file = parseMemberFile(Uint8Array.from(data).buffer);
    assert.deepEqual(file.rows, [
      { Nombre: "Lucía", Apellidos: "Peña", Dirección: "Cádiz", DNI: "00012A" },
    ]);
  }
  for (const bytes of [
    [0xef, 0xbb, 0xbf, 0xc3],
    [0xff, 0xfe, 0],
    [0x41, 0, 0x42],
  ])
    assert.throws(() => parseMemberFile(Uint8Array.from(bytes).buffer), /UTF-8/);
  assert.throws(() => csv("Nombre,Apellidos\nAna,Pe�a"), /UTF-8/);
});

test("XLS and XLSX workbook bytes bypass CSV decoding and retain Unicode member names", () => {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Nombre", "Apellidos", "DNI"],
    ["Núria", "Muñoz", "00354Z"],
  ]);
  XLSX.utils.book_append_sheet(book, sheet, "Soci");
  for (const bookType of ["xls", "xlsx"] as const) {
    const file = parseMemberFile(XLSX.write(book, { type: "array", bookType }));
    assert.deepEqual(file.rows, [{ Nombre: "Núria", Apellidos: "Muñoz", DNI: "00354Z" }]);
  }
});
