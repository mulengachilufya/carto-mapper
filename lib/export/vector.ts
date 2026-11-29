import "server-only";
import PDFDocument from "pdfkit";
import svgToPdf from "svg-to-pdfkit";
import { zipSync } from "fflate";
import type { ArtworkFont } from "./fonts";

export async function makePdf(svg: string, width: number, height: number, fonts: ArtworkFont[]) {
  const document = new PDFDocument({ size: [width, height], margin: 0, compress: true });
  const bytes: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    document.on("data", (chunk: Buffer) => bytes.push(chunk));
    document.on("end", () => resolve(Buffer.concat(bytes)));
    document.on("error", reject);
  });
  const lookups = new Map<string, string>();
  fonts.forEach(({ family, weight, bytes }, i) => {
    const name = `MapFont${i}`;
    document.registerFont(name, bytes);
    lookups.set(`${family}:${weight}`, name);
  });
  svgToPdf(document, svg, 0, 0, {
    width, height, assumePt: true,
    fontCallback: (family, bold, italic) => {
      const primary = family.split(",")[0].trim().replace(/['"]/g, "");
      return lookups.get(`${primary}:${bold ? 700 : 400}`)
        ?? (bold ? italic ? "Helvetica-BoldOblique" : "Helvetica-Bold" : italic ? "Helvetica-Oblique" : "Helvetica");
    },
  });
  document.end();
  return done;
}

export function standaloneSvg(svg: string, fonts: ArtworkFont[]) {
  const styles = fonts.map(({ family, weight, bytes }) =>
    `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype')}`,
  ).join("");
  return styles ? svg.replace(/<defs>/, `<defs><style>${styles}</style>`) : svg;
}

export function makeArchive(filename: string, svg: string, pdf: Buffer) {
  return zipSync({ [`${filename}.svg`]: new TextEncoder().encode(svg), [`${filename}.pdf`]: pdf });
}
