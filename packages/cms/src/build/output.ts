import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import type { RenderedPage } from './render.js';

export interface OutputOptions {
  outDir: string;
}

/** Security W52 H5 — a urlPrefix or slug with ".." must not write into a neighbouring folder. */
export function assertInside(outDir: string, filePath: string): void {
  if (!resolve(filePath).startsWith(resolve(outDir) + sep)) {
    throw new Error(`Refusing to write outside the output folder: ${filePath}`);
  }
}

export function writeOutput(pages: RenderedPage[], options: OutputOptions): void {
  const { outDir } = options;

  for (const page of pages) {
    const filePath = join(outDir, page.path);
    assertInside(outDir, filePath);
    const dir = dirname(filePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(filePath, page.content, 'utf-8');
  }
}
