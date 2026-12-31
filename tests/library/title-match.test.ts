/** Searching an 8bitdb library, and the model a file is run on. */
import { describe, expect, it } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import { matchesTitle, modelForFile } from '@/library/title-match.ts';

describe('browsing', () => {
  const title = { title: 'The Wall', aliases: ['Brickwork'], publisher: 'Syntaxsoft', developer: 'A Key', genre: 'Puzzle Game' };
  const match = (query: string, genres: string[] = []) => matchesTitle(title, parseLibraryQuery(query), new Set(genres));

  it('finds a title by its alias and by who wrote it', () => {
    expect(match('brick')).toBe(true);
    expect(match('publisher:key')).toBe(true);
    expect(match('wall -brick')).toBe(false);
  });

  it('leaves an undated title out of a year search', () => {
    expect(match('year:1984')).toBe(false);
  });

  it('filters by genre', () => {
    expect(match('', ['Puzzle Game'])).toBe(true);
    expect(match('', ['Utility'])).toBe(false);
  });

  it('keeps the current model when the file runs on it, and switches otherwise', () => {
    const file = { models: ['mtx512', 'rs128'] };
    expect(modelForFile(file, 'rs128')).toBe('rs128');
    expect(modelForFile(file, 'mtx500')).toBe('mtx512');
  });
});
