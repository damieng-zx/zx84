/** ZXDB language codes. The names below are rows of ZXDB's own `languages` table. */

import { describe, it, expect } from 'vitest';
import { fileLanguages, languageFlag, languageNames } from '@/library/zxdb-languages.ts';

describe('languageNames', () => {
  it('splits a combination into its languages', () => {
    expect(languageNames('Multi-language: English, Spanish')).toEqual(['English', 'Spanish']);
    expect(languageNames('Multi-language: Afrikaans, English')).toEqual(['Afrikaans', 'English']);
  });

  it('keeps a single language whole', () => {
    expect(languageNames('Serbo-Croatian')).toEqual(['Serbo-Croatian']);
  });
});

describe('fileLanguages', () => {
  const names = new Map([['en', ['English']], ['es', ['Spanish']], ['34', ['English', 'Spanish']]]);

  it('uses the file\'s own language over its title\'s', () => {
    expect(fileLanguages('es', 'en', names)).toEqual(['Spanish']);
  });

  it('takes the title\'s language when the file has none', () => {
    expect(fileLanguages(null, 'es', names)).toEqual(['Spanish']);
    expect(fileLanguages(null, '34', names)).toEqual(['English', 'Spanish']);
  });

  it('is empty when neither has one', () => {
    expect(fileLanguages(null, null, names)).toEqual([]);
  });
});

describe('languageFlag', () => {
  it('gives the flag of the country, not of the language code', () => {
    expect(languageFlag('Spanish')).toBe('🇪🇸');
    expect(languageFlag('English')).toBe('🇬🇧');    // code en
    expect(languageFlag('Czech')).toBe('🇨🇿');      // code cs
    expect(languageFlag('Danish')).toBe('🇩🇰');     // code da
    expect(languageFlag('Slovenian')).toBe('🇸🇮');  // code sl, which is Sierra Leone
    expect(languageFlag('Swedish')).toBe('🇸🇪');    // code sv, which is El Salvador
  });

  it('gives none to a language without a country, or to Unknown', () => {
    expect(languageFlag('Esperanto')).toBeUndefined();
    expect(languageFlag('Yugoslavian')).toBeUndefined();
    expect(languageFlag('')).toBeUndefined();
  });
});
