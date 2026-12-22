/**
 * The on-screen keyboard's caps must say what each model's BIOS types at that
 * matrix cell. Expectations come from the BIOS key decode tables themselves
 * (unshifted and SHIFT tables): the HB-55's JIS table puts `;+` at [1,7] and
 * `:*` at [2,0]; the HB-55P's types `£~` at [2,1] and nothing at [2,5].
 */

import { describe, expect, it } from 'vitest';
import { HX10_KEY_INDEX, msxKeyForModel } from '@/machines/msx/ui/keyboard/layout.ts';
import type { MsxModel } from '@/models.ts';

function legends(id: string, model: MsxModel): string | null {
  const key = msxKeyForModel(HX10_KEY_INDEX.get(id)!, model);
  return key === null ? null : `${key.main}${key.shift ?? ''}`;
}

describe('MSX keyboard legends per model', () => {
  it('HX-10 keeps the international caps', () => {
    expect(legends('semicolon', 'hx-10')).toBe(';:');
    expect(legends('backquote', 'hx-10')).toBe('`~');
    expect(legends('pound', 'hx-10')).toBe('£');
  });

  it('HB-55 SHIFT+; is + and : has its own cap where the HX-10 has quote', () => {
    expect(legends('semicolon', 'hb-55')).toBe(';+');
    expect(legends('quote', 'hb-55')).toBe(':*');
  });

  it('HB-55 JIS number row and brackets', () => {
    expect(legends('2', 'hb-55')).toBe('2"');
    expect(legends('0', 'hb-55')).toBe('0');
    expect(legends('equal', 'hb-55')).toBe('^~');
    expect(legends('open-bracket', 'hb-55')).toBe('@`');
    expect(legends('backquote', 'hb-55')).toBe(']}');
  });

  it('HB-55 underscore cap only types with SHIFT', () => {
    const key = msxKeyForModel(HX10_KEY_INDEX.get('pound')!, 'hb-55')!;
    expect(key.main).toBe('');
    expect(key.shift).toBe('_');
  });

  it('HB-55P puts £ on the backquote cell and has no cap at [2,5]', () => {
    expect(legends('backquote', 'hb-55p')).toBe('£~');
    expect(legends('pound', 'hb-55p')).toBeNull();
    expect(legends('semicolon', 'hb-55p')).toBe(';:');
  });
});
