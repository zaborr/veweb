import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_DICTIONARIES } from '@veweb/domain';
import { describe, expect, it } from 'vitest';

/**
 * Every Spanish text the API and the worker can show someone (error
 * messages, inbox notices) must be in the server dictionaries. Found by
 * looking for quoted strings that read as Spanish sentences.
 */
const ROOTS = ['../../api/src', '../../worker/src'].map((dir) =>
  fileURLToPath(new URL(dir, import.meta.url)),
);
const SPANISH_WORD =
  /\b(el|la|las|los|de|del|tu|tus|que|no|un|una|ya|con|por|para|es|en|se|hay|este|esta|esa|ese|solo|como|mucho|y|a|al|lo|le|su|sus|mi)\b/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' || name === 'cli' ? [] : files(path);
    return name.endsWith('.ts') && !name.includes('.test.') ? [path] : [];
  });
}

function spanishTexts(): Set<string> {
  const found = new Set<string>();
  for (const file of ROOTS.flatMap(files)) {
    const src = readFileSync(file, 'utf8')
      .replace(/(^|\s)\/\/.*$/gm, '$1')
      .replace(/^\s*\/\*[\s\S]*?\*\//gm, '');
    for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
      const text = m[1]!.replace(/\\(.)/g, '$1');
      if (
        /[A-Za-záéíóúñ]{2,}[ .]/.test(text) &&
        text.trim().includes(' ') &&
        (/[áéíóúñ¿¡]/.test(text) || SPANISH_WORD.test(text))
      ) {
        found.add(text);
      }
    }
  }
  return found;
}

const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join();

describe('server translations', () => {
  const texts = spanishTexts();

  it('finds the texts', () => {
    expect(texts.size).toBeGreaterThan(100);
  });

  for (const [lang, dict] of Object.entries(SERVER_DICTIONARIES)) {
    it(`${lang} has every text, with the same {placeholders}`, () => {
      expect([...texts].filter((k) => !(k in dict))).toEqual([]);
      expect([...texts].filter((k) => k in dict && placeholders(k) !== placeholders(dict[k]!))).toEqual([]);
    });
  }
});
