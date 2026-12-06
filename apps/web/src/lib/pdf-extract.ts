import { extractProgramsFromPdfLines, type PdfTextLine, type Program } from "@coursewise/core";

/**
 * Reads a browser-printed Calendar PDF entirely client-side using pdfjs-dist,
 * reconstructs text lines with their font sizes, and extracts Program records.
 */
export async function extractProgramsFromPdfFile(
  file: Pick<File, "arrayBuffer">,
  options?: { officialUrl?: string; fallbackYear?: string },
): Promise<{ programs: Program[]; notes: string[] }> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;

  const lines: PdfTextLine[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; str: string; h: number }[]>();

    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const y = Math.round((item.transform[5] ?? 0) / 2) * 2;
      const x = item.transform[4] ?? 0;
      const h = Math.round(Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) * 10) / 10;
      const list = rows.get(y) ?? [];
      list.push({ x, str: item.str, h });
      rows.set(y, list);
    }

    const sortedRows = [...rows.entries()].sort((a, b) => b[0] - a[0]);
    for (const [, items] of sortedRows) {
      items.sort((a, b) => a.x - b.x);
      const text = items
        .map((i) => i.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!text) continue;
      const fontSize = Math.max(...items.map((i) => i.h));
      lines.push({ text, fontSize });
    }
  }

  return extractProgramsFromPdfLines(lines, options);
}
