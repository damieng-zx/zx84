/** Links into archive.org: which address a browser may fetch. */
import { describe, expect, it } from 'vitest';
import { browserUrl, shortenLink } from '@/library/catalogue.ts';

describe('browserUrl', () => {
  it('asks for a file that stands alone by the address with CORS headers', () =>
    expect(browserUrl('https://archive.org/download/item/Games%2FPengo.zip')).toBe('https://archive.org/cors/item/Games%2FPengo.zip'));

  it('leaves a file inside an archive where it is', () => {
    for (const url of ['https://archive.org/download/item/all.zip/Games%2FPengo.zip', 'https://archive.org/download/item/Games.rar/RUNNER.dsk']) {
      expect(browserUrl(url)).toBe(url);
    }
  });

  it('leaves other sites alone', () =>
    expect(browserUrl('https://example.org/download/item/Pengo.zip')).toBe('https://example.org/download/item/Pengo.zip'));
});

it('shortens the address the browser uses', () =>
  expect(shortenLink('https://archive.org/download/item/Pengo.zip', { tapes: { name: 'Tapes', url: 'https://archive.org/cors/item/' } })).toBe('tapes:Pengo.zip'));
