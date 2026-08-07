/**
 * Ported (near-verbatim) from `artifacts/il-portal/src/lib/csv.ts`'s
 * `parseCsv`/`parseCsvRow`. Kept as a small standalone copy rather than a
 * cross-package import since il-portal and api-server are separate
 * workspace packages with browser vs. Node build targets.
 */

function dedupeHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h) => {
    const count = seen.get(h) ?? 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === ",") {
        out.push(cur);
        cur = "";
      } else if (ch === '"' && cur === "") {
        inQ = true;
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return [];
  const headers = dedupeHeaders(parseCsvRow(lines[0]!).map((h) => h.trim()));
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]!);
    const r: Record<string, string> = {};
    headers.forEach((h, j) => {
      r[h] = cols[j] ?? "";
    });
    rows.push(r);
  }
  return rows;
}
