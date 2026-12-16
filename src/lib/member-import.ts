import { calendarDate, isAdult, madridToday } from "./member-administration.ts";
import * as XLSX from "xlsx";

export type FieldKey =
  | "ignore"
  | "full_name"
  | "first_name"
  | "last_name"
  | "birth_date"
  | "expires_at"
  | "dni_number"
  | "email"
  | "phone"
  | "city"
  | "address"
  | "postal_code";

export const FIELD_OPTIONS: Array<{ key: FieldKey; label: string }> = [
  { key: "ignore", label: "— Ignorar —" },
  { key: "full_name", label: "Nombre completo" },
  { key: "first_name", label: "Nombre" },
  { key: "last_name", label: "Apellidos" },
  { key: "birth_date", label: "Fecha de nacimiento" },
  { key: "expires_at", label: "Vencimiento de la cuota" },
  { key: "dni_number", label: "DNI / NIE" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Teléfono" },
  { key: "city", label: "Ciudad" },
  { key: "address", label: "Dirección" },
  { key: "postal_code", label: "Código postal" },
];

export function guessMapping(header: string): FieldKey {
  const h = header
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (/(nombre completo|full.?name|nome completo)/.test(h)) return "full_name";
  if (/(^nombre|first.?name|^nome$)/.test(h)) return "first_name";
  if (/(apellid|last.?name|cognom|surname)/.test(h)) return "last_name";
  if (/(nacim|birth|nascita|dob|fecha.*nac)/.test(h)) return "birth_date";
  if (/(expir|ven[cç]|caduc|valid until|scadenz|valido hasta)/.test(h)) return "expires_at";
  if (/(dni|nie|documento|document)/.test(h)) return "dni_number";
  if (/(email|correo|e.?mail)/.test(h)) return "email";
  if (/(tel|phone|movil|cell)/.test(h)) return "phone";
  if (/(ciudad|city|citta|localidad)/.test(h)) return "city";
  if (/(direcc|address|via|calle)/.test(h)) return "address";
  if (/(cp|c\.p|postal|zip|codice postale)/.test(h)) return "postal_code";
  return "ignore";
}

export type ParsedFile = { headers: string[]; rows: Record<string, string>[] };
export type Mapping = Record<string, FieldKey>;
export type ImportIssue = { row: number; reason: string; data: Record<string, string> };
export type Preview = {
  accepted: { row: number; data: Record<string, string>; payload: Record<string, string> }[];
  skipped: ImportIssue[];
};

// Decode exported CSV before passing Unicode to SheetJS. Forcing a single
// code page on both CSV and binary workbooks can silently corrupt names.
function memberSheetInput(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const [a, b, c, d] = bytes;
  const binary =
    (a === 0x50 && b === 0x4b && c < 0x09 && d < 0x09) ||
    (a === 0xd0 && b === 0xcf && c === 0x11 && d === 0xe0) ||
    (a === 0x09 && b <= 0x08);
  if (binary) return bytes;
  const marked =
    a === 0xff && b === 0xfe
      ? "utf-16le"
      : a === 0xfe && b === 0xff
        ? "utf-16be"
        : a === 0xef && b === 0xbb && c === 0xbf
          ? "utf-8"
          : null;
  const invalid = "No se puede leer el texto. Exporta el archivo en CSV UTF-8 o Excel.";
  let text: string;
  try {
    text = new TextDecoder(marked ?? "utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Older Spanish/Italian desktop spreadsheets export unmarked Windows CSV.
    if (marked) throw Error(invalid);
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  if (text.includes("\0") || text.includes("\uFFFD")) throw Error(invalid);
  return text;
}

export function parseMemberFile(buffer: ArrayBuffer): ParsedFile {
  if (buffer.byteLength > 8 * 1024 * 1024)
    throw Error("El archivo supera 8 MB. Divídelo en lotes.");
  const input = memberSheetInput(buffer);
  const workbook = XLSX.read(input, {
    type: typeof input === "string" ? "string" : "array",
    raw: true,
    cellNF: true,
    cellFormula: true,
    sheetRows: 5002,
    sheets: 0,
  });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.["!ref"]) throw Error("El archivo está vacío.");
  const range = XLSX.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"]);
  if (range.e.r > 5000 || range.e.c > 79)
    throw Error("Máximo 5.000 filas de datos y 80 columnas por lote.");
  const date1904 = !!workbook.Workbook?.WBProps?.date1904;
  const read = (r: number, c: number) => {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })];
    if (!cell) return "";
    if (cell.f || cell.t === "e")
      throw Error(`Revisa la fila ${r + 1}. Pega solo valores, sin fórmulas ni errores.`);
    if (cell.t === "n" && XLSX.SSF.is_date((cell.z as string) || "")) {
      const d = XLSX.SSF.parse_date_code(cell.v, { date1904 });
      if (!d) return "";
      return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
    return String(cell.w ?? cell.v ?? "").trim();
  };
  const headers = Array.from({ length: range.e.c - range.s.c + 1 }, (_, i) =>
    read(range.s.r, i + range.s.c),
  );
  if (
    new Set(headers).size !== headers.length ||
    headers.some(
      (h) => !h || h === "__line" || h.length > 100 || Object.hasOwn(Object.prototype, h),
    )
  )
    throw Error("Cada columna necesita un encabezado único y legible.");
  const rows: ParsedFile["rows"] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const row = Object.fromEntries(headers.map((h, i) => [h, read(r, range.s.c + i)]));
    if (Object.values(row).some(Boolean)) {
      Object.defineProperty(row, "__line", { value: r + 1 });
      rows.push(row);
    }
  }
  if (!rows.length) throw Error("El archivo no contiene datos.");
  return { headers, rows };
}

export function previewMembers(file: ParsedFile, mapping: Mapping, today = madridToday()): Preview {
  const fields = file.headers.map((h) => mapping[h]).filter((k) => k && k !== "ignore");
  if (fields.length !== new Set(fields).size) throw Error("Asigna cada campo una sola vez.");
  if (
    !fields.includes("full_name") &&
    !(fields.includes("first_name") && fields.includes("last_name"))
  )
    throw Error("Asigna nombre y apellidos o el nombre completo.");
  if (
    !fields.includes("dni_number") ||
    !fields.includes("birth_date") ||
    !fields.includes("expires_at")
  )
    throw Error("Asigna DNI, nacimiento y vencimiento de la cuota.");
  const accepted: Preview["accepted"] = [],
    skipped: ImportIssue[] = [];
  const seen = new Set<string>();
  file.rows.forEach((data, index) => {
    const row = Number(data.__line) || index + 2;
    const rec: Record<string, string> = {};
    for (const h of file.headers)
      if (mapping[h] && mapping[h] !== "ignore") rec[mapping[h]] = data[h]?.trim() ?? "";
    const [first, ...rest] = (rec.full_name || "").split(/\s+/);
    rec.first_name ||= first;
    rec.last_name ||= rest.join(" ");
    delete rec.full_name;
    rec.dni_number = rec.dni_number.toUpperCase().replace(/[\s.-]/g, "");
    const birth = calendarDate(rec.birth_date),
      expires = calendarDate(rec.expires_at);
    let reason = "";
    if (
      !rec.first_name ||
      !rec.last_name ||
      rec.first_name.length > 120 ||
      rec.last_name.length > 160
    )
      reason = "Revisa nombre y apellidos";
    else if (!/^[A-Z0-9]{3,40}$/.test(rec.dni_number)) reason = "Documento no válido";
    else if (!birth || birth === "1900-01-01") reason = "Nacimiento sin verificar";
    else if (!isAdult(birth, today)) reason = "No acredita 18 años";
    else if (!expires) reason = "Vencimiento sin verificar";
    else if (expires < today) reason = "Cuota caducada";
    else if (rec.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rec.email)) reason = "Email no válido";
    else if (seen.has(rec.dni_number)) reason = "Documento duplicado en el archivo";
    if (reason) skipped.push({ row, reason, data });
    else {
      seen.add(rec.dni_number);
      accepted.push({ row, data, payload: { ...rec, birth_date: birth!, expires_at: expires! } });
    }
  });
  return { accepted, skipped };
}

export function excludeExisting(preview: Preview, existing: string[]): Preview {
  const duplicates = new Set(existing);
  const skipped = [...preview.skipped];
  const accepted = preview.accepted.filter(({ row, data, payload }) => {
    if (!duplicates.has(payload.dni_number)) return true;
    skipped.push({ row, data, reason: "Documento ya registrado en este club" });
    return false;
  });
  return { accepted, skipped: skipped.sort((a, b) => a.row - b.row) };
}
