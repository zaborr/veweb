// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from './index';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'i18n' ? [] : files(path);
    return /\.tsx?$/.test(name) && !name.includes('.test.') ? [path] : [];
  });
}

const unescape = (s: string) => s.replace(/\\(.)/g, '$1');

/** Every Spanish text the screens pass to t() or plural(). */
function keys(): Set<string> {
  const found = new Set<string>();
  for (const file of files(SRC)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) found.add(unescape(m[1]!));
    for (const m of src.matchAll(/\bplural\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) {
      found.add(unescape(m[1]!));
      found.add(unescape(m[2]!));
    }
  }
  return found;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  const all = keys();

  it('finds the texts', () => {
    expect(all.size).toBeGreaterThan(300);
  });

  for (const [lang, dict] of Object.entries(DICTIONARIES)) {
    it(`${lang} has every text, with the same {placeholders}`, () => {
      const missing = [...all].filter((k) => !(k in dict));
      expect(missing).toEqual([]);
      const wrong = [...all].filter(
        (k) => k in dict && placeholders(k).join() !== placeholders(dict[k]!).join(),
      );
      expect(wrong).toEqual([]);
    });

    it(`${lang} has no leftover texts`, () => {
      expect(Object.keys(dict).filter((k) => !all.has(k))).toEqual([]);
    });
  }
});
