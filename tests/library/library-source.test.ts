/**
 * Downloading library files from the sites a library names. The rules under
 * test: links are tried in order, only the image with the expected checksum is
 * accepted (on its own or inside a zip), and a library already fetched still
 * opens offline.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock('@/store/persistence.ts', () => ({
  dbLoad: vi.fn(async (key: string) => store.get(key) ?? null),
  dbSave: vi.fn(async (key: string, data: Uint8Array) => { store.set(key, data); }),
}));

import { crc32Hex, downloadLibraryFile, fetchLibrary, linksElsewhere, linkUrl, type LibraryFile, type LibrarySources } from '@/library/library-source.ts';

const SOURCES: LibrarySources = {
  one: { name: 'Site one', url: 'https://one.example/files/' },
  two: { name: 'Site two', url: 'https://two.example/get?file=' },
};

/** "g GCE 1982",$80 then 21 bytes of 7. */
const IMAGE = new Uint8Array(32).fill(7);
IMAGE.set([0x67, 0x20, 0x47, 0x43, 0x45, 0x20, 0x31, 0x39, 0x38, 0x32, 0x80]);
/** Made with Python's zipfile: Other.bin (32 zero bytes), then Game.bin (IMAGE). */
const ZIP = Uint8Array.from(atob(
  'UEsDBBQAAAAAAAAAIQCtVQoZIAAAACAAAAAJAAAAT3RoZXIuYmluAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQSwMEFAAAAAgAAAAhALtXlp8PAAAAIAAAAAgAAABHYW1lLmJpbktXcHd2VTC0tDBqYMcGAFBLAQIUABQAAAAAAAAAIQCtVQoZIAAAACAAAAAJAAAAAAAAAAAAAACAAQAAAABPdGhlci5iaW5QSwECFAAUAAAACAAAACEAu1eWnw8AAAAgAAAACAAAAAAAAAAAAAAAgAFHAAAAR2FtZS5iaW5QSwUGAAAAAAIAAgBtAAAAfAAAAAAA',
), c => c.charCodeAt(0));
/** The checksum is from Python's zlib.crc32. */
const file = (...links: string[]): LibraryFile => ({ links, size: 32, crc32: '9f9657bb' });

/** Answer each URL with its body, and anything else with a 404. */
function serve(bodies: Record<string, Uint8Array | string>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    return url in bodies ? new Response(bodies[url] as BodyInit) : new Response('', { status: 404 });
  }));
  return asked;
}

beforeEach(() => { store.clear(); });

describe('linkUrl', () => {
  it('appends the path to its source as it stands, colons and escapes included', () => {
    expect(linkUrl('one:a%2Fb%20(1983).zip', SOURCES)).toBe('https://one.example/files/a%2Fb%20(1983).zip');
    expect(linkUrl('two:x:y', SOURCES)).toBe('https://two.example/get?file=x:y');
  });

  it('takes a full https URL as it is', () => {
    expect(linkUrl('https://other.example/a.bin', SOURCES)).toBe('https://other.example/a.bin');
  });

  it('has no URL for an unknown source, no source, or plain http', () => {
    expect(linkUrl('three:a.bin', SOURCES)).toBeNull();
    expect(linkUrl('a.bin', SOURCES)).toBeNull();
    expect(linkUrl('http://other.example/a.bin', SOURCES)).toBeNull();
  });
});

describe('crc32Hex', () => {
  it('keeps leading zeros', () => {
    expect(crc32Hex(new Uint8Array([62, 0]))).toBe('001c0982');
  });
});

describe('downloadLibraryFile', () => {
  it('returns a bare image', async () => {
    serve({ 'https://one.example/files/game.bin': IMAGE });
    expect(await downloadLibraryFile(file('one:game.bin'), SOURCES, ['.bin'])).toEqual(IMAGE);
  });

  it('picks the image out of a zip by its checksum, not its position', async () => {
    serve({ 'https://one.example/files/game.zip': ZIP });
    expect(await downloadLibraryFile(file('one:game.zip'), SOURCES, ['.bin'])).toEqual(IMAGE);
  });

  it('goes on to the next link after a missing file, a wrong image and a web page', async () => {
    const asked = serve({
      'https://one.example/files/wrong.bin': new Uint8Array(32),
      'https://one.example/files/page.bin': '<!doctype html><title>Are you human?</title>',
      'https://two.example/get?file=game.bin': IMAGE,
    });
    const links = ['one:missing.bin', 'one:wrong.bin', 'one:page.bin', 'two:game.bin'];
    expect(await downloadLibraryFile(file(...links), SOURCES, ['.bin'])).toEqual(IMAGE);
    expect(asked).toHaveLength(4);
  });

  it('stops at the first link that works', async () => {
    const asked = serve({ 'https://one.example/files/game.bin': IMAGE, 'https://two.example/get?file=game.bin': IMAGE });
    await downloadLibraryFile(file('one:game.bin', 'two:game.bin'), SOURCES, ['.bin']);
    expect(asked).toEqual(['https://one.example/files/game.bin']);
  });

  it('fails rather than return an image with another checksum', async () => {
    serve({ 'https://one.example/files/game.bin': new Uint8Array(32) });
    await expect(downloadLibraryFile(file('one:game.bin'), SOURCES, ['.bin'])).rejects.toThrow('not the expected image');
  });
});

describe('fetchLibrary', () => {
  const URL_ = 'https://zx84files.bitsparse.com/library/vectrex.json';

  it('opens the last good copy when the library cannot be fetched', async () => {
    serve({ [URL_]: '{"titles":[1]}' });
    expect(await fetchLibrary('vectrex')).toEqual({ titles: [1] });
    serve({});
    expect(await fetchLibrary('vectrex')).toEqual({ titles: [1] });
  });

  it('does not let a broken document replace the last good copy', async () => {
    serve({ [URL_]: '{"titles":[1]}' });
    await fetchLibrary('vectrex');
    serve({ [URL_]: '<html>' });
    expect(await fetchLibrary('vectrex')).toEqual({ titles: [1] });
    serve({});
    expect(await fetchLibrary('vectrex')).toEqual({ titles: [1] });
  });

  it('fails when there is nothing to fall back on', async () => {
    serve({});
    await expect(fetchLibrary('vectrex')).rejects.toThrow('HTTP 404');
  });
});

describe('saying who hosts a library', () => {
  const provider = { name: 'Site one', url: 'https://one.example/about', removal: 'https://help.one.example/' };

  it('finds nothing amiss when every link goes to the provider', () => {
    expect(linksElsewhere([file('one:a.zip', 'https://one.example/b.zip')], SOURCES, provider)).toEqual([]);
  });

  it.each([
    ['another source, though the first link is right', ['one:a.zip', 'two:a.zip'], ['two:a.zip']],
    ['a full address elsewhere', ['https://zx84files.bitsparse.com/a.zip'], ['https://zx84files.bitsparse.com/a.zip']],
    ['a site whose name only ends alike', ['https://not-one.example/a.zip'], ['https://not-one.example/a.zip']],
    ['a source nobody named', ['three:a.zip'], ['three:a.zip']],
  ])('reports %s', (_, links, elsewhere) => {
    expect(linksElsewhere([file(...links)], SOURCES, provider)).toEqual(elsewhere);
  });
});
