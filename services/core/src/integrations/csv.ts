// CSV as spreadsheets write it (RFC 4180): quoted fields, doubled quotes, CRLF, a byte-order mark.

export interface CsvRow {
  /** The line of the file where the row starts, from 1. */
  line: number;
  /** Null: a quote that is not closed, or a stray one. */
  fields: string[] | null;
}

/** Empty lines are left out. */
export function parseCsv(text: string): CsvRow[] {
  const input = text.replace(/^﻿/, "");
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = "";
  let line = 1;
  let start = 1;
  let quoted = false;
  let closed = false;
  let bad = false;

  const endRow = () => {
    fields.push(field);
    if (bad || quoted) rows.push({ line: start, fields: null });
    else if (fields.length > 1 || field.trim()) rows.push({ line: start, fields });
    fields = [];
    field = "";
    closed = false;
    bad = false;
  };

  for (let i = 0; i < input.length; i++) {
    const c = input[i] as string;
    if (c === "\n") line += 1;
    if (quoted) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ",") {
      fields.push(field);
      field = "";
      closed = false;
    } else if (c === "\n") {
      endRow();
      start = line;
    } else if (c === "\r" && input[i + 1] === "\n") {
      // The newline ends the row.
    } else if (c === '"' && !field && !closed) quoted = true;
    else {
      if (closed || c === '"') bad = true;
      field += c;
    }
  }
  if (field || fields.length || quoted || closed) endRow();
  return rows;
}
