/**
 * PDFs de ejemplo para los materiales de la demo. Se generan siempre iguales
 * a partir del título, así el seed sabe el tamaño y `pnpm storage:init` sube
 * exactamente esos bytes.
 */

/** Solo ASCII imprimible (Helvetica básica) y sin caracteres especiales de PDF. */
function pdfText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "-")
    .replace(/([\\()])/g, "\\$1");
}

/** PDF de una página con un título y una línea de aviso. */
export function demoPdf(title: string): Uint8Array {
  const content = [
    "BT /F1 20 Tf 72 740 Td",
    `(${pdfText(title)}) Tj`,
    "0 -32 Td /F1 12 Tf",
    "(Material de ejemplo de la demo de Tiza.) Tj",
    "ET",
  ].join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Nombre con que se descarga: la última parte de la clave. */
export function demoFilename(storageKey: string): string {
  return storageKey.split("/").pop() ?? storageKey;
}
