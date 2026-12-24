import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

// The words of a PDF and where they stand on its pages. PDF.js runs in a
// thread of its own with a memory cap and a deadline, so a crafted file can
// cost the site neither, and the library is loaded only while one is read.

export type Word = { text: string; x: number; y: number; width: number };

const READER = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const pdfjs = await import(workerData.library);
  const task = pdfjs.getDocument({ data: workerData.data, cMapUrl: workerData.cmaps, cMapPacked: true, standardFontDataUrl: workerData.fonts, useSystemFonts: false, maxImageSize: 0, verbosity: 0 });
  const file = await task.promise;
  const pages = [];
  for (let number = 1; number <= Math.min(file.numPages, workerData.pages); number++) {
    const page = await file.getPage(number);
    const { items } = await page.getTextContent();
    pages.push(items.filter((item) => item.str && item.str.trim()).slice(0, 5000).map((item) => ({ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width })));
    page.cleanup();
  }
  parentPort.postMessage({ pages });
})().catch((error) => parentPort.postMessage({ error: String(error && error.message || error) }));
`;

const SECONDS = 20;

export function pdfWords(data: Buffer, pages = 80): Promise<Word[][] | null> {
  let library: string;
  // Resolved from the folder the server runs in: the bundle has no node_modules of its own.
  try { library = createRequire(join(process.cwd(), "package.json")).resolve("pdfjs-dist/legacy/build/pdf.mjs"); }
  catch { return Promise.resolve(null); }
  const root = dirname(dirname(dirname(library)));
  return new Promise((resolve) => {
    const worker = new Worker(READER, {
      eval: true,
      workerData: { library: pathToFileURL(library).href, cmaps: `${root}/cmaps/`, fonts: `${root}/standard_fonts/`, data: new Uint8Array(data), pages },
      resourceLimits: { maxOldGenerationSizeMb: 192 },
      stdout: true, stderr: true,
    });
    const done = (value: Word[][] | null) => { clearTimeout(timer); void worker.terminate(); resolve(value); };
    const timer = setTimeout(() => done(null), SECONDS * 1000);
    worker.once("message", (message: { pages?: Word[][] }) => done(message.pages ?? null));
    worker.once("error", () => done(null));
    worker.once("exit", () => done(null));
  });
}
