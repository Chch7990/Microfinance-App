export type XlsxRow = Record<string, unknown>;

function esc(value: unknown): string {
  const text = value == null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function downloadXlsx(filename: string, sheets: Array<{ name: string; rows: XlsxRow[]; columns?: string[] }>) {
  const sheet = sheets[0];
  const columns = sheet?.columns ?? Array.from(new Set((sheet?.rows ?? []).flatMap((row) => Object.keys(row))));
  const lines = [columns.map(esc).join(",")];
  for (const row of sheet?.rows ?? []) lines.push(columns.map((column) => esc(row[column])).join(","));
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/\.xlsx$/i, ".csv");
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}