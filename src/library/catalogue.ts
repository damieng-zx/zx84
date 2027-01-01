/**
 * What the library builders read from 8bitdb, the catalogue of titles curated
 * by hand in a repository of its own.
 */

import type { LibrarySources } from './library-source.ts';

/** A download that makes up an image, or part of one. */
export interface CataloguePart {
  url: string;
  filename?: string;
}

export interface CatalogueFile extends CataloguePart {
  format: string;
  /** The rest of the image, in order, when it is in more than one file. */
  parts?: CataloguePart[];
  /** What tells this file from the title's others. */
  label?: string;
  models?: string[];
  /** What to type at the system's prompt to start it. */
  start?: string;
  /** How it starts: `swap` for a side or disc a running program asks for. */
  boot?: string;
  /** It was seen running on those models. */
  verified?: boolean;
  notes?: string;
}

/** The parts of an 8bitdb title record the libraries use. */
export interface CatalogueTitle {
  id: string;
  title: string;
  aliases?: string[];
  year?: number;
  publisher?: string;
  developer?: string;
  genre: string;
  tags?: string[];
  files: CatalogueFile[];
}

/** A file a builder left out. */
export interface SkippedFile { id: string; url: string; reason: string }

/** `url` as a `<source>:<path>` link when a source covers it. */
export function shortenLink(url: string, sources: LibrarySources): string {
  for (const [id, source] of Object.entries(sources)) {
    if (url.startsWith(source.url)) return `${id}:${url.slice(source.url.length)}`;
  }
  return url;
}
