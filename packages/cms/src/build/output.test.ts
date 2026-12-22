import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeOutput } from './output.js';

describe('writeOutput stays inside its folder (W52 H5)', () => {
  const root = () => mkdtempSync(join(tmpdir(), 'w52-out-'));
  const page = (path: string) => [{ path, content: 'x' }] as never;
  it('refuses a path that climbs out, and writes nothing', () => {
    const r = root();
    expect(() => writeOutput(page('/../../other/public/index.html'), { outDir: join(r, 'a', 'dist') })).toThrow();
    expect(existsSync(join(r, 'other'))).toBe(false);
  });
  it('writes an ordinary page (negative control)', () => {
    const r = root();
    writeOutput(page('blog/post/index.html'), { outDir: join(r, 'dist') });
    expect(existsSync(join(r, 'dist', 'blog/post/index.html'))).toBe(true);
  });
});
