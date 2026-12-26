/**
 * ZXDB language codes. `languages` maps a code to a name, and most codes are ISO
 * 639-1 ("es" = "Spanish"). The numbered ones each stand for a combination:
 * "34" = "Multi-language: English, Spanish".
 */

const MULTI_PREFIX = 'Multi-language: ';

/** The individual languages behind one `languages.text`. */
export function languageNames(text: string): string[] {
  if (!text.startsWith(MULTI_PREFIX)) return [text];
  return text.slice(MULTI_PREFIX.length).split(',').map(name => name.trim()).filter(name => name !== '');
}

/** The languages a file is in: its own, or its title's when ZXDB gives the file
 *  none. Empty when neither has one. */
export function fileLanguages(
  fileCode: string | null, titleCode: string | null, names: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  return names.get(fileCode || titleCode || '') ?? [];
}

/** ISO 3166-1 country whose flag stands for a language. Languages with no country
 *  of their own (Basque, Catalan, Esperanto, Galician, Latin) or whose country is
 *  gone (Serbo-Croatian, "Yugoslavian") are left out and show no flag. */
const FLAG_COUNTRY: Readonly<Record<string, string>> = {
  Afrikaans: 'ZA', Belarusian: 'BY', Bosnian: 'BA', Chinese: 'CN', Croatian: 'HR',
  Czech: 'CZ', Danish: 'DK', Dutch: 'NL', English: 'GB', Estonian: 'EE', Finnish: 'FI',
  French: 'FR', German: 'DE', Greek: 'GR', Hebrew: 'IL', Hungarian: 'HU', Icelandic: 'IS',
  Indonesian: 'ID', Italian: 'IT', Japanese: 'JP', Latvian: 'LV', Lithuanian: 'LT',
  Norwegian: 'NO', Persian: 'IR', Polish: 'PL', Portuguese: 'PT', Romanian: 'RO',
  Russian: 'RU', Serbian: 'RS', Slovak: 'SK', Slovenian: 'SI', Spanish: 'ES',
  Swedish: 'SE', Turkish: 'TR', Ukrainian: 'UA',
};

/** The flag emoji for a language name, or undefined when it has none. */
export function languageFlag(language: string): string | undefined {
  const country = FLAG_COUNTRY[language];
  // A flag is its country code spelled in regional indicators, U+1F1E6 being "A".
  return country && String.fromCodePoint(...[...country].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
}
