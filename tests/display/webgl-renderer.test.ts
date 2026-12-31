/**
 * webgl-renderer.ts — which passes run, in what order, at what size, with what
 * parameters.
 *
 * There is no GPU in node, so a recording mock stands in for WebGL2 and these
 * tests stop at what reaches it. What the shaders then draw is not covered here.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── GL mock ──────────────────────────────────────────────────────────────

type Uniform = { name: string; value: any };

class MockProgram {
  shaders: MockShader[] = [];
  uniforms = new Map<string, { name: string; lastValue: any }>();
  attribs = new Map<string, number>();
  uniformLog: Uniform[] = [];
}

class MockTexture {
  width = 0;
  height = 0;
  filterMin: number | null = null;
  filterMag: number | null = null;
  internalFormat = 0;
}

class MockBuffer { data: Float32Array | null = null; }
class MockFramebuffer { attachment: MockTexture | null = null; }
class MockShader { source = ''; compileOk = true; }

interface MockGLOptions {
  compileShader?: (src: string) => boolean;
  linkProgram?: () => boolean;
}

function makeMockGL(opts: MockGLOptions = {}) {
  const log: { call: string; args: any[] }[] = [];
  const record = (call: string, ...args: any[]) => { log.push({ call, args }); };

  let activeUnit = 0x84C0; // TEXTURE0
  const boundTextures = new Map<number, MockTexture | null>(); // per unit
  let boundProgram: MockProgram | null = null;
  let boundFramebuffer: MockFramebuffer | null = null;
  let boundArrayBuffer: MockBuffer | null = null;

  const programs: MockProgram[] = [];
  const shaders: MockShader[] = [];
  const textures: MockTexture[] = [];
  const buffers: MockBuffer[] = [];
  const framebuffers: MockFramebuffer[] = [];

  const drawCalls: { mode: number; first: number; count: number; viewport: [number, number, number, number]; program: MockProgram | null; framebuffer: MockFramebuffer | null; activeUnit: number; boundTextureOnUnit0: MockTexture | null; boundTextureOnUnit1: MockTexture | null }[] = [];
  let viewport: [number, number, number, number] = [0, 0, 0, 0];

  const deleted = {
    programs: [] as MockProgram[],
    shaders: [] as MockShader[],
    textures: [] as MockTexture[],
    buffers: [] as MockBuffer[],
    framebuffers: [] as MockFramebuffer[],
  };
  let contextLost = false;

  const gl: any = {
    // ── constants ──
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88E4,
    VERTEX_SHADER: 0x8B31, FRAGMENT_SHADER: 0x8B30,
    COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82,
    TEXTURE_2D: 0x0DE1, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812F,
    RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, FLOAT: 0x1406,
    FRAMEBUFFER: 0x8D40, COLOR_ATTACHMENT0: 0x8CE0,
    TEXTURE0: 0x84C0, TEXTURE1: 0x84C1, TEXTURE2: 0x84C2,
    TRIANGLE_STRIP: 0x0005, TRIANGLES: 0x0004, SRGB8_ALPHA8: 0x8C43,
    R8UI: 0x8232, RGBA8UI: 0x8D7C, RGBA16I: 0x8D88, RGBA32UI: 0x8D70, RGBA32I: 0x8D82, INT: 0x1404, UNSIGNED_INT: 0x1405, RED_INTEGER: 0x8D94, RGBA_INTEGER: 0x8D99, SHORT: 0x1402,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243, BROWSER_DEFAULT_WEBGL: 0x9244, NONE: 0,

    // ── buffers ──
    createBuffer() { const b = new MockBuffer(); buffers.push(b); return b; },
    bindBuffer(_target: number, b: MockBuffer | null) { boundArrayBuffer = b; record('bindBuffer', b); },
    bufferData(_target: number, data: Float32Array, _usage: number) {
      if (boundArrayBuffer) boundArrayBuffer.data = data;
    },

    // ── shaders / programs ──
    createShader(_type: number) { const s = new MockShader(); shaders.push(s); return s; },
    shaderSource(s: MockShader, src: string) { s.source = src; if (opts.compileShader) s.compileOk = opts.compileShader(src); },
    compileShader(_s: MockShader) {},
    getShaderParameter(s: MockShader, p: number) { return p === gl.COMPILE_STATUS ? s.compileOk : 0; },
    getShaderInfoLog(_s: MockShader) { return 'mock compile error'; },
    createProgram() { const p = new MockProgram(); programs.push(p); return p; },
    attachShader(p: MockProgram, s: MockShader) { p.shaders.push(s); },
    linkProgram(_p: MockProgram) {},
    getProgramParameter(_p: MockProgram, param: number) {
      if (param === gl.LINK_STATUS) return opts.linkProgram ? opts.linkProgram() : true;
      return 0;
    },
    getProgramInfoLog(_p: MockProgram) { return 'mock link error'; },
    useProgram(p: MockProgram | null) { boundProgram = p; record('useProgram', p); },
    getUniformLocation(p: MockProgram, name: string) {
      if (!p.uniforms.has(name)) p.uniforms.set(name, { name, lastValue: undefined });
      return p.uniforms.get(name)!;
    },
    getAttribLocation(p: MockProgram, name: string) {
      if (!p.attribs.has(name)) p.attribs.set(name, p.attribs.size);
      return p.attribs.get(name)!;
    },
    enableVertexAttribArray(_loc: number) {},
    vertexAttribPointer(_loc: number, _size: number, _type: number, _norm: boolean, _stride: number, _off: number) {},

    // ── uniforms ──
    uniform1f(loc: any, v: number) { if (loc && boundProgram) { loc.lastValue = v; boundProgram.uniformLog.push({ name: loc.name, value: v }); } },
    uniform1i(loc: any, v: number) { if (loc && boundProgram) { loc.lastValue = v; boundProgram.uniformLog.push({ name: loc.name, value: v }); } },
    uniform3f(loc: any, a: number, b: number, c: number) { if (loc && boundProgram) { loc.lastValue = [a, b, c]; boundProgram.uniformLog.push({ name: loc.name, value: [a, b, c] }); } },
    uniform4i(loc: any, a: number, b: number, c: number, d: number) { if (loc && boundProgram) { loc.lastValue = [a, b, c, d]; boundProgram.uniformLog.push({ name: loc.name, value: [a, b, c, d] }); } },
    uniform4f(loc: any, a: number, b: number, c: number, d: number) { if (loc && boundProgram) { loc.lastValue = [a, b, c, d]; boundProgram.uniformLog.push({ name: loc.name, value: [a, b, c, d] }); } },
    uniform2i(loc: any, a: number, b: number) { if (loc && boundProgram) { loc.lastValue = [a, b]; boundProgram.uniformLog.push({ name: loc.name, value: [a, b] }); } },
    uniform2f(loc: any, a: number, b: number) { if (loc && boundProgram) { loc.lastValue = [a, b]; boundProgram.uniformLog.push({ name: loc.name, value: [a, b] }); } },

    // ── textures ──
    createTexture() { const t = new MockTexture(); textures.push(t); return t; },
    bindTexture(_target: number, t: MockTexture | null) { boundTextures.set(activeUnit, t); record('bindTexture', activeUnit, t); },
    activeTexture(unit: number) { activeUnit = unit; record('activeTexture', unit); },
    texParameteri(_target: number, pname: number, value: number) {
      const t = boundTextures.get(activeUnit);
      if (!t) return;
      if (pname === gl.TEXTURE_MIN_FILTER) t.filterMin = value;
      else if (pname === gl.TEXTURE_MAG_FILTER) t.filterMag = value;
    },
    texImage2D(...args: any[]) {
      const t = boundTextures.get(activeUnit);
      if (!t) return;
      if (args.length === 9) {
        t.width = args[3]; t.height = args[4]; t.internalFormat = args[2];
      }
    },
    texSubImage2D(...args: any[]) { record('texSubImage2D', ...args); },

    // ── framebuffer ──
    createFramebuffer() { const f = new MockFramebuffer(); framebuffers.push(f); return f; },
    bindFramebuffer(_target: number, f: MockFramebuffer | null) { boundFramebuffer = f; record('bindFramebuffer', f); },
    framebufferTexture2D(_target: number, _attach: number, _texTarget: number, t: MockTexture, _level: number) {
      if (boundFramebuffer) boundFramebuffer.attachment = t;
    },

    // ── deletion / context loss ──
    deleteProgram(p: MockProgram) { deleted.programs.push(p); },
    deleteShader(s: MockShader) { deleted.shaders.push(s); },
    deleteTexture(t: MockTexture) { deleted.textures.push(t); },
    deleteBuffer(b: MockBuffer) { deleted.buffers.push(b); },
    deleteFramebuffer(f: MockFramebuffer) { deleted.framebuffers.push(f); },
    getExtension(name: string) {
      if (name === 'WEBGL_lose_context') return { loseContext() { contextLost = true; } };
      return null;
    },

    // ── draw ──
    viewport(x: number, y: number, w: number, h: number) { viewport = [x, y, w, h]; },
    drawArrays(mode: number, first: number, count: number) {
      drawCalls.push({
        mode, first, count, viewport: [...viewport],
        program: boundProgram,
        framebuffer: boundFramebuffer,
        activeUnit,
        boundTextureOnUnit0: boundTextures.get(gl.TEXTURE0) ?? null,
        boundTextureOnUnit1: boundTextures.get(gl.TEXTURE1) ?? null,
      });
    },
  };

  return { gl, programs, shaders, textures, drawCalls, log, deleted, isContextLost: () => contextLost, getBoundProgram: () => boundProgram, get activeUnit() { return activeUnit; } };
}

// ── DOM stubs ────────────────────────────────────────────────────────────

class StubCanvas {
  width = 0; height = 0; style: Record<string, string> = {};
  contextReturn: any;
  constructor(contextReturn: any) { this.contextReturn = contextReturn; }
  kinds: string[] = [];
  getContext(kind: string, _opts: any): any { this.kinds.push(kind); return this.contextReturn; }
}

function installEnv(dpr: number): { restore: () => void } {
  const prevWin = (globalThis as any).window;
  (globalThis as any).window = { devicePixelRatio: dpr };
  return {
    restore() {
      (globalThis as any).window = prevWin;
    },
  };
}

// ── Module under test ────────────────────────────────────────────────────

import { packColors, Recolor } from '@/display/recolor.ts';
import { WebGLRenderer } from '@/display/webgl-renderer.ts';
import { MASK_APERTURE, MASK_LCD, RAW_LOOK, type ScreenLook } from '@/display/look.ts';
import { DITHER_DISPLAY, DITHER_MACHINE, DITHER_NONE, panelColors, SUBPIXELS_BGR, SUBPIXELS_RGB } from '@/display/lcd.ts';

let env: { restore: () => void };
beforeEach(() => { env = installEnv(1); });
afterEach(() => { env.restore(); vi.restoreAllMocks(); });

function makeRenderer(w = 352, h = 288, glOpts?: MockGLOptions, aspect = 1) {
  const mock = makeMockGL(glOpts);
  const canvas = new StubCanvas(mock.gl) as unknown as HTMLCanvasElement;
  const r = new WebGLRenderer(canvas, w, h, aspect);
  /** Draw one frame and return its draw calls. */
  const frame = (bw = w, bh = h) => {
    mock.drawCalls.length = 0;
    r.updateTexture(new Uint8Array(bw * bh * 4));
    return [...mock.drawCalls];
  };
  const look = (l: Partial<ScreenLook>) => r.setLook({ ...RAW_LOOK, ...l });
  return { r, canvas: canvas as any as StubCanvas, mock, frame, look };
}

type Draw = ReturnType<ReturnType<typeof makeRenderer>['frame']>[number];
const value = (d: Draw, name: string) => d.program!.uniforms.get(name)?.lastValue;
/** Passes are told apart by a uniform only they set. */
const passName = (d: Draw): string =>
  value(d, 'u_repeat') !== undefined ? 'direct'
    : value(d, 'u_outWidth') !== undefined ? 'signal'
    : value(d, 'u_decay') !== undefined ? 'persist'
      : value(d, 'u_sigma') !== undefined ? 'blur'
        : value(d, 'u_lag') !== undefined ? 'response'
          : value(d, 'u_leak') !== undefined ? 'panel'
            : value(d, 'u_idle') !== undefined ? 'plasma'
            : value(d, 'u_scanlines') !== undefined ? 'tube' : 'upscale';
const names = (ds: Draw[]) => ds.map(passName);
const tubeOf = (ds: Draw[]) => ds.find(d => passName(d) === 'tube')!;
const signalOf = (ds: Draw[]) => ds.find(d => passName(d) === 'signal')!;

describe('WebGLRenderer frame reuse', () => {
  it('uploads the first black frame and catches a one-pixel change in a reused buffer', () => {
    const { r, mock, frame } = makeRenderer(3, 2);
    const uploads = () => mock.log.filter(e => e.call === 'texSubImage2D').length;
    expect(names(frame())).toEqual(['direct']);
    expect(frame()).toEqual([]);
    expect(uploads()).toBe(1);
    const pixels = new Uint8Array(32).subarray(4, 28);
    r.updateTexture(pixels);
    expect(uploads()).toBe(1);
    pixels[22] = 255;
    r.updateTexture(pixels);
    expect(uploads()).toBe(2);
    expect(names(mock.drawCalls)).toEqual(['direct']);
    pixels[22] = 0;
    r.updateTexture(pixels);
    expect(uploads()).toBe(3);
  });

  it('uploads changed palette colours on pause even when the source stays the same', () => {
    const { r, mock } = makeRenderer(1, 1);
    const white = new Uint8Array([255, 255, 255, 255]);
    r.updateTexture(white);
    r.setRecolor(new Recolor(packColors([0xff0000])));
    expect(r.needsRefresh).toBe(true);
    r.updateTexture(white);
    r.updateTexture(white);
    r.setRecolor(null);
    r.updateTexture(white);
    const uploads = mock.log.filter(e => e.call === 'texSubImage2D');
    expect(uploads.map(e => Array.from(e.args[8]))).toEqual([
      [255, 255, 255, 255], [255, 0, 0, 255], [255, 255, 255, 255],
    ]);
  });

  it('counts a cached TEXT submission even when no pixels changed', () => {
    const { r, frame } = makeRenderer(4, 2);
    frame();
    const submitted = r.submissionId;
    expect(names(frame())).toEqual([]);
    expect(r.submissionId).not.toBe(submitted);
  });

  it('repaints a paused picture after a crop or scale and uploads again after a reshape', () => {
    const { r, mock, frame } = makeRenderer(4, 2);
    frame();
    expect(r.needsRefresh).toBe(false);
    r.setViewport(1, 0, 2, 2);
    expect(r.needsRefresh).toBe(true);
    expect(names(frame())).toEqual(['direct']);
    r.setScale(3);
    expect(names(frame())).toEqual(['direct']);
    expect(mock.log.filter(e => e.call === 'texSubImage2D')).toHaveLength(1);
    r.resize(2, 4);
    expect(names(frame(2, 4))).toEqual(['direct']);
    expect(mock.log.filter(e => e.call === 'texSubImage2D')).toHaveLength(2);
  });

  const animations: Partial<ScreenLook>[] = [
    { noise: 0.3 }, { signal: 'composite' }, { signal: 'rf' }, { persistence: 0.5 },
    { roll: 0.1 }, { glow: 0.1 }, { curvature: 0.1 }, { mask: MASK_LCD, lag: 0.5 },
    { mask: MASK_LCD, uneven: 0.5 }, { mask: MASK_LCD, plasma: true, banding: 0.2 },
  ];
  it.each(animations)('animates %j without re-uploading, then settles after switching off', effect => {
    const { r, mock, frame, look } = makeRenderer(8, 8);
    look(effect);
    const first = value(signalOf(frame()), 'u_frame');
    expect(r.needsRefresh).toBe(true);
    expect(value(signalOf(frame()), 'u_frame')).toBe(first + 1);
    look({});
    expect(names(frame())).toEqual(['direct']);
    expect(r.needsRefresh).toBe(false);
    expect(frame()).toEqual([]);
    expect(mock.log.filter(e => e.call === 'texSubImage2D')).toHaveLength(1);
  });
});

describe('WebGLRenderer construction', () => {
  it('asks for WebGL2 only, so a failure leaves the canvas free for the 2D fallback', () => {
    expect(makeRenderer().canvas.kinds).toEqual(['webgl2']);
    const none = new StubCanvas(null) as unknown as HTMLCanvasElement;
    expect(() => new WebGLRenderer(none, 16, 16)).toThrow(/WebGL2 not supported/);
  });

  it('throws on shader compile and link failure', () => {
    expect(() => makeRenderer(16, 16, { compileShader: () => false })).toThrow(/Shader compile failed/);
    expect(() => makeRenderer(16, 16, { linkProgram: () => false })).toThrow(/Shader link failed/);
  });

  it('does not compile an upscaler until one is chosen', () => {
    const { mock, frame, look } = makeRenderer();
    const built = mock.programs.length;
    frame();
    expect(mock.programs).toHaveLength(built);
    look({ scalingMode: 5 });
    frame();
    frame();
    expect(mock.programs).toHaveLength(built + 1);
  });
});

describe('WebGLRenderer size', () => {
  it('backs the canvas at scale device pixels per line, and only the CSS box follows DPR', () => {
    env.restore(); env = installEnv(2);
    const { canvas } = makeRenderer(100, 50);   // scale defaults to 2
    expect([canvas.width, canvas.height]).toEqual([200, 100]);
    expect(canvas.style.width).toBe('100px');
  });

  it('draws at the shown width for pixels that are not square, so nothing rescales the mask', () => {
    // CPC: 768 half-width pixels at 3x are 1152 physical pixels, not 2304 squeezed by CSS.
    const { canvas, r, frame } = makeRenderer(768, 272, undefined, 0.5);
    r.setScale(3);
    expect([canvas.width, canvas.height]).toEqual([1152, 816]);
    expect(canvas.style.width).toBe('1152px');
    expect(tubeOf(frame()).viewport).toEqual([0, 0, 1152, 816]);
  });

  it('rounds a fractional width to whole pixels (VBXE: 656 x 0.4 = 262.4)', () => {
    env.restore(); env = installEnv(1.25);
    const { canvas, r } = makeRenderer(672, 240, undefined, 0.4);
    r.setScale(1);
    r.setViewport(8, 12, 656, 216);
    expect(canvas.width).toBe(262);
    expect(canvas.style.width).toBe('209.6px');   // 262 / 1.25: 1:1 with physical pixels
  });

  it('setScale rounds and never goes below 1', () => {
    const { r, canvas } = makeRenderer(100, 100);
    r.setScale(0.4);
    expect(canvas.width).toBe(100);
    r.setScale(2.7);
    expect(canvas.width).toBe(300);
  });

  it('resize takes the new buffer whole, dropping an earlier crop', () => {
    const { r, canvas, frame } = makeRenderer(352, 288);
    r.setViewport(16, 16, 320, 256);
    r.resize(256, 192);
    expect([canvas.width, canvas.height]).toEqual([512, 384]);
    expect(value(frame(256, 192)[0], 'u_view')).toEqual([0, 0, 256, 192]);
  });

  it('counts scanlines, not buffer rows, when the buffer has two rows to a line', () => {
    const { r, frame, look } = makeRenderer(640, 512);
    look({ scanlines: 0.5 });
    r.setOversample(2);
    const draws = frame();
    expect(value(tubeOf(draws), 'u_lines')).toBe(256);
    expect(value(tubeOf(draws), 'u_rows')).toBe(512);
    expect(value(signalOf(draws), 'u_rowsPerLine')).toBe(2);
  });
});

describe('WebGLRenderer passes', () => {
  it.each([1, 2, 4])('draws raw RGB straight to the canvas at %ix', scale => {
    const { r, frame } = makeRenderer(304, 240);
    r.setScale(scale);
    const draws = frame();
    expect(names(draws)).toEqual(['direct']);
    expect(draws[0].framebuffer).toBeNull();
    expect(value(draws[0], 'u_repeat')).toEqual([scale, scale]);
    expect(draws[0].viewport).toEqual([0, 0, 304 * scale, 240 * scale]);
  });

  it('checks both axes again when the aspect, scale or oversampling changes', () => {
    const { r, frame } = makeRenderer(768, 272);
    r.setPixelAspectX(0.5);
    expect(value(frame()[0], 'u_repeat')).toEqual([1, 2]);
    r.setScale(3);
    expect(names(frame())).toEqual(['signal', 'tube']);
    r.setPixelAspectX(1);
    expect(value(frame()[0], 'u_repeat')).toEqual([3, 3]);
    r.setOversample(2);
    expect(names(frame())).toEqual(['signal', 'tube']);
    r.setScale(4);
    expect(value(frame()[0], 'u_repeat')).toEqual([2, 2]);
  });

  it('ignores the inactive monitor controls and colour metadata supplied by the shell', () => {
    const { frame, look } = makeRenderer();
    look({ maskStrength: 0.6, wires: 0.12, ntsc: true, colorBlock: [8, 8] });
    expect(names(frame())).toEqual(['direct']);
  });

  const effects: Partial<ScreenLook>[] = [
    { brightness: 0.01 }, { contrast: 0.8 }, { saturation: 0 }, { gamma: 1.2 },
    { phosphor: [0, 1, 0] }, { invert: true }, { attrGrid: 0.2 }, { drive: 0.9 },
    { whitePoint: 7000 }, { blackLevel: 0.1 }, { softness: 0.1 }, { scanlines: 0.5 },
    { convergence: 0.1 }, { signal: 'svideo' }, { mask: MASK_APERTURE, maskStrength: 0.5 },
  ];
  it.each(effects)('restores the signal and tube for %j on a held frame', effect => {
    const { frame, look } = makeRenderer(8, 8);
    expect(names(frame())).toEqual(['direct']);
    look(effect);
    expect(names(frame())).toEqual(['signal', 'tube']);
    look({});
    expect(names(frame())).toEqual(['direct']);
  });

  it('runs every pass in the order a set does', () => {
    const { frame, look } = makeRenderer();
    look({ scalingMode: 4, persistence: 0.5, glow: 0.5 });
    expect(names(frame())).toEqual(['upscale', 'signal', 'persist', 'blur', 'blur', 'tube']);
  });

  it('the signal is one row per source row and as wide as the output', () => {
    const { frame, look } = makeRenderer(352, 288);
    look({ softness: 0.2 });
    expect(signalOf(frame()).viewport).toEqual([0, 0, 704, 288]);
  });

  it('keeps intermediate light as sRGB, so the GPU blends and filters it in linear', () => {
    const { frame, look } = makeRenderer();
    look({ persistence: 0.5, glow: 0.5 });
    for (const d of frame().filter(x => x.framebuffer)) {
      expect(d.framebuffer!.attachment!.internalFormat).toBe(0x8C43);
    }
  });

  it('never reads the phosphor it is writing, and feeds each frame to the next', () => {
    const { frame, look } = makeRenderer();
    look({ persistence: 0.5 });
    const first = frame().find(d => passName(d) === 'persist')!;
    const second = frame().find(d => passName(d) === 'persist')!;
    expect(first.boundTextureOnUnit1).not.toBe(first.framebuffer!.attachment);
    expect(second.boundTextureOnUnit1).toBe(first.framebuffer!.attachment);
    expect(second.framebuffer!.attachment).toBe(first.boundTextureOnUnit1);
  });

  it('afterglow always fades: even at full it keeps less than the whole of the last frame', () => {
    const { frame, look } = makeRenderer();
    look({ persistence: 99 });
    const decay = value(frame().find(d => passName(d) === 'persist')!, 'u_decay');
    expect(decay).toBeGreaterThan(0.5);
    expect(decay).toBeLessThan(1);
  });

  it('samples only the cropped part of the source', () => {
    const { r, frame } = makeRenderer(352, 288);
    r.setViewport(16, 24, 320, 240);
    expect(value(frame()[0], 'u_view')).toEqual([16, 24, 320, 240]);
    r.setPixelAspectX(0.75);
    expect(value(signalOf(frame()), 'u_view')).toEqual([16, 24, 320, 240]);
  });
});

describe('WebGLRenderer upscalers', () => {
  it('draws at the display scale and hands the signal that image, flipped back', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(4);
    look({ scalingMode: 5 });
    const draws = frame();
    expect(draws[0].viewport).toEqual([0, 0, 400, 200]);
    expect(value(draws[1], 'u_view')).toEqual([0, 0, 400, 200]);
    expect(value(draws[1], 'u_flip')).toBe(1);
    expect(value(draws[1], 'u_rowsPerLine')).toBe(4);
  });

  it('gives an upscaler the machine\'s pixels, not the dots they are drawn with', () => {
    // A blank CPC picture: 640 half-width dots, four of them to a mode 0 pixel.
    const { r, frame, look } = makeRenderer(640, 200, undefined, 0.5);
    r.setScale(4);
    look({ scalingMode: 5 });
    const draws = frame();
    expect(value(draws[0], 'u_texSize')).toEqual([160, 200]);
    expect(draws[0].viewport).toEqual([0, 0, 1280, 800]);
  });

  it('softens xBR-lv2\'s edges by the scale it is drawn at', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(3);
    look({ scalingMode: 4 });
    expect(value(frame()[0], 'u_scale')).toBe(3);
  });

  it('leaves out ScaleFX/MMPX when a line is not a size it can draw', () => {
    // Mode 7 text: two different rows to a line, so 1 output row each at 2x.
    const { r, mock, look } = makeRenderer(100, 4);
    r.setOversample(2);
    r.setScale(2);
    look({ scalingMode: 8 });
    const rowsDiffer = new Uint8Array(100 * 4 * 4);
    rowsDiffer[100 * 4] = 255;
    mock.drawCalls.length = 0;
    r.updateTexture(rowsDiffer);
    expect(names(mock.drawCalls)).toEqual(['signal', 'tube']);
  });

  it('Depixelize works on the pixels and draws at the size of the picture', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(5);
    r.setViewport(10, 5, 80, 40);
    look({ scalingMode: 7 });
    const draws = frame();
    const last = draws.length - 3;                  // then the signal and the tube
    expect(names(draws.slice(last))).toEqual(['upscale', 'signal', 'tube']);
    expect(draws[0].viewport).toEqual([0, 0, 100, 50]);
    // Everything between is one entry to a corner, one more than pixels.
    for (const d of draws.slice(1, last)) expect(d.viewport).toEqual([0, 0, 101, 51]);
    expect(value(draws[last], 'u_view')).toEqual([10, 5, 80, 40]);
    expect(draws[last].viewport).toEqual([0, 0, 400, 200]);
  });

  it('Depixelize never reads the points it is moving', () => {
    const { frame, look } = makeRenderer(100, 50);
    look({ scalingMode: 7 });
    for (const d of frame().filter(x => value(x, 'u_turn') !== undefined)) {
      expect(d.boundTextureOnUnit1).not.toBe(d.framebuffer!.attachment);
    }
  });

  /** The size each pass of an upscaler draws. */
  const passSizes = (mode: number, scale: number) => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(scale);
    r.setViewport(10, 5, 80, 40);
    look({ scalingMode: mode });
    return frame().filter(d => passName(d) === 'upscale').map(d => d.viewport.slice(2));
  };

  it('one that cannot draw at a scale comes back at the next it can', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    look({ scalingMode: 8 });
    const last = [2, 5, 3, 1, 4].map(scale => {
      r.setScale(scale);
      return frame().filter(d => passName(d) === 'upscale').at(-1)?.viewport.slice(2);
    });
    expect(last).toEqual([[200, 100], undefined, [300, 150], undefined, [400, 200]]);
  });

  it('ScaleFX/MMPX doubles with MMPX, trebles with ScaleFX, and makes the rest of both', () => {
    const scaleFx = [[100, 50], [100, 50], [100, 50], [100, 50]];   // its tables
    expect(passSizes(8, 1)).toEqual([]);
    expect(passSizes(8, 2)).toEqual([[160, 80]]);
    expect(passSizes(8, 3)).toEqual([...scaleFx, [240, 120]]);
    // The first of two draws the whole picture, not the part shown.
    expect(passSizes(8, 4)).toEqual([[200, 100], [320, 160]]);
    expect(passSizes(8, 5)).toEqual([]);
    expect(passSizes(8, 6)).toEqual([...scaleFx, [300, 150], [480, 240]]);
  });

  it('the second step of two sees the same part of the picture', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(4);
    r.setViewport(10, 5, 80, 40);
    look({ scalingMode: 8 });
    const second = frame()[1];                      // the uniforms as they were left
    expect(value(second, 'u_view')).toEqual([20, 10, 160, 80]);
    expect(value(second, 'u_size')).toEqual([200, 100]);
    expect(value(second, 'u_flip')).toBe(1);
  });

  it('Contour needs to know the blocks that colours come in', () => {
    const { r, frame, look } = makeRenderer(100, 50);
    r.setScale(5);
    r.setViewport(10, 5, 80, 40);
    look({ scalingMode: 9 });
    expect(names(frame())).toEqual(['signal', 'tube']);
    look({ scalingMode: 9, colorBlock: [8, 8] });
    const sizes = frame().filter(d => passName(d) === 'upscale').map(d => d.viewport.slice(2));
    // Blocks across, the last of them cut short, by lines; then pixels; then the output.
    expect(sizes).toEqual([[13, 50], [100, 50], [100, 50], [100, 50], [100, 50], [400, 200]]);
  });

  it('an unknown mode shows the picture without one', () => {
    const { frame, look } = makeRenderer();
    look({ scalingMode: 99 });
    expect(names(frame())).toEqual(['signal', 'tube']);
  });

  it('one that will not compile is reported and skipped, not fatal', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { frame, look } = makeRenderer(352, 288, { compileShader: src => !src.includes('gl_FragColor') });
    look({ scalingMode: 5 });
    expect(names(frame())).toEqual(['signal', 'tube']);
    frame();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('WebGLRenderer look', () => {
  it('holds every value to the range the shaders are written for', () => {
    const { frame, look } = makeRenderer();
    look({ brightness: -9, contrast: 9, saturation: 9, gamma: 0, scanlines: 9, softness: -1, curvature: 9, tubeShape: 7 });
    const draws = frame();
    const s = signalOf(draws), t = tubeOf(draws);
    expect([value(s, 'u_brightness'), value(s, 'u_contrast'), value(s, 'u_saturation'), value(s, 'u_gamma')])
      .toEqual([-1, 2, 2, 0.25]);
    expect([value(t, 'u_scanlines'), value(t, 'u_softness'), value(t, 'u_curvature'), value(t, 'u_tubeShape')])
      .toEqual([1, 0, 1, 1]);
  });

  it('a setting turned off again really goes off', () => {
    const { frame, look } = makeRenderer();
    look({ noise: 0.7, phosphor: [1, 0.69, 0] });
    let s = signalOf(frame());
    expect([value(s, 'u_noise'), value(s, 'u_mono'), value(s, 'u_phosphor')]).toEqual([0.7, 1, [1, 0.69, 0]]);
    look({ scanlines: 0.5 });
    s = signalOf(frame());
    expect([value(s, 'u_noise'), value(s, 'u_mono')]).toEqual([0, 0]);
  });

  it('a monochrome tube has one gun, so nothing to misalign', () => {
    const { frame, look } = makeRenderer();
    look({ convergence: 0.5 });
    expect(value(tubeOf(frame()), 'u_convergence')).toBe(0.5);
    look({ convergence: 0.5, phosphor: [0.2, 1, 0.2] });
    expect(value(tubeOf(frame()), 'u_convergence')).toBe(0);
  });

  it('uses the subcarrier of the TV system', () => {
    // Cycles per square pixel: 4.43361875 / 7.375 for PAL, 3.579545 / 6.136 for NTSC.
    const { frame, look } = makeRenderer();
    look({ signal: 'composite' });
    expect(value(signalOf(frame()), 'u_cycles')).toBeCloseTo(0.6012, 4);
    look({ signal: 'composite', ntsc: true });
    expect(value(signalOf(frame()), 'u_cycles')).toBeCloseTo(0.5834, 4);
  });

  it('holds the phase still from line to line and frame to frame for a machine with one crystal', () => {
    // A 128K Spectrum: 5 cycles to 8 pixels, 456 pixels to a line, 311 lines.
    const { frame, look } = makeRenderer();
    look({ signal: 'composite', carrier: { perPixel: 0.625, perLine: 285, perFrame: 88635 } });
    frame();
    const signal = signalOf(frame());
    expect(['u_cycles', 'u_lineStep', 'u_phase'].map(u => value(signal, u))).toEqual([0.625, 0, 0]);
    look({ signal: 'composite' });
    const pal = signalOf(frame());
    expect(value(pal, 'u_lineStep')).toBe(0.75);
    expect(value(pal, 'u_phase')).toBeGreaterThan(0);
  });

  it('measures the subcarrier against the shown width, not the number of pixels', () => {
    // Half-width pixels: two of them span what one square pixel does.
    const { frame, look } = makeRenderer(640, 200, undefined, 0.5);
    look({ signal: 'composite' });
    expect(value(signalOf(frame()), 'u_squareWidth')).toBeCloseTo(2, 6);
  });

  it('draws a tube mask at the same size at every scale, but only a third as strong at 1x', () => {
    const { r, frame, look } = makeRenderer(352, 288);
    look({ mask: MASK_APERTURE, maskStrength: 0.5, maskPitch: 0.64 });
    for (const scale of [1, 2, 3, 6]) {
      r.setScale(scale);
      const tube = tubeOf(frame());
      expect(value(tube, 'u_mask')).toBe(MASK_APERTURE);
      expect(value(tube, 'u_maskStrength')).toBeCloseTo(scale === 1 ? 0.5 / 3 : 0.5, 6);
      expect(value(tube, 'u_maskSize')[0]).toBe(4);    // 0.64 mm at 6 pixels to the millimetre: 3.84
    }
  });

  it('draws the finest grille at 1x exactly as at 2x', () => {
    const { r, frame, look } = makeRenderer(352, 288);
    look({ mask: MASK_APERTURE, maskStrength: 0.4, maskPitch: 0.25 });
    for (const scale of [1, 2]) {
      r.setScale(scale);
      const tube = tubeOf(frame());
      expect(value(tube, 'u_maskSize')[0], `${scale}x`).toBe(2);
      expect(value(tube, 'u_maskStrength'), `${scale}x`).toBeCloseTo(0.5, 6);
    }
  });
});

describe('WebGLRenderer flat panel', () => {
  const panelOf = (ds: Draw[]) => ds.find(d => passName(d) === 'panel')!;

  it('takes the place of the tube, and of all that only a tube does', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, persistence: 0.5, glow: 0.5, scanlines: 1 });
    expect(names(frame())).toEqual(['signal', 'panel']);
    look({ mask: MASK_APERTURE });
    expect(names(frame())).toEqual(['signal', 'tube']);
  });

  it('a slow one starts each frame from where the last one got to', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, lag: 0.5 });
    const first = frame();
    expect(names(first)).toEqual(['signal', 'response', 'panel']);
    const second = frame();
    expect(second[1].boundTextureOnUnit1).toBe(first[1].framebuffer!.attachment);
    expect(second[1].framebuffer!.attachment).not.toBe(second[1].boundTextureOnUnit1);
    expect(second[2].boundTextureOnUnit0).toBe(second[1].framebuffer!.attachment);
  });

  it('counts its pixels in the machine\'s, over the part shown', () => {
    const { r, frame, look } = makeRenderer(352, 288);
    r.setViewport(16, 24, 320, 240);
    look({ mask: MASK_LCD });
    expect(value(panelOf(frame()), 'u_cells')).toEqual([320, 240]);
  });

  it('a monochrome one is sent greys and has no colour stripes', () => {
    const { r, frame, look } = makeRenderer();
    r.setScale(4);
    look({ mask: MASK_LCD, subpixels: SUBPIXELS_BGR });
    let draws = frame();
    expect([value(signalOf(draws), 'u_mono'), value(panelOf(draws), 'u_mono'), value(panelOf(draws), 'u_bgr')]).toEqual([0, 0, 1]);
    expect(value(panelOf(draws), 'u_stripes')).toBeGreaterThan(0);
    look({ mask: MASK_LCD, subpixels: SUBPIXELS_RGB, grain: 0.5, panel: panelColors('green') });
    draws = frame();
    expect([value(signalOf(draws), 'u_mono'), value(signalOf(draws), 'u_phosphor')]).toEqual([1, [1, 1, 1]]);
    expect([value(panelOf(draws), 'u_mono'), value(panelOf(draws), 'u_stripes')]).toEqual([1, 0]);
    expect(value(panelOf(draws), 'u_grain')).toBe(0.5);
    look({ mask: MASK_LCD, grain: 0.5 });
    expect(value(panelOf(frame()), 'u_grain')).toBe(0);
  });

  it('the gaps of a monochrome one are there for unlit pixels to show against, with the grid off', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, maskStrength: 0, unlit: 0.2, panel: panelColors('blue') });
    const panel = panelOf(frame());
    expect([value(panel, 'u_strength'), value(panel, 'u_gap')]).toEqual([0, 0.2]);
  });

  it('inverts the picture before it reaches the panel, so that the pixels that are on swap too', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD });
    expect(value(signalOf(frame()), 'u_invert')).toBe(0);
    look({ mask: MASK_LCD, invert: true });
    expect(value(signalOf(frame()), 'u_invert')).toBe(1);
  });

  it('the pixels of a monochrome panel cast a shadow on the ground behind them', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, shadow: 0.4, panel: panelColors('green') });
    expect(value(panelOf(frame()), 'u_shadow')).toBe(0.4);
  });

  it('light that varies over a panel is dithered, and even light is left exact', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD });
    const even = panelOf(frame());
    expect([value(even, 'u_uneven'), value(even, 'u_dither')]).toEqual([0, 0]);
    look({ mask: MASK_LCD, uneven: 0.5 });
    const uneven = panelOf(frame());
    expect([value(uneven, 'u_uneven'), value(uneven, 'u_dither')]).toEqual([0.5, 1]);
  });

  it('the attribute grid lies over a panel and over any tube', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, attrGrid: 0.4 });
    expect(value(panelOf(frame()), 'u_attrGrid')).toBe(0.4);
    look({ mask: MASK_APERTURE, maskStrength: 0.5, attrGrid: 0.4 });
    const tube = tubeOf(frame());
    expect([value(tube, 'u_mask'), value(tube, 'u_attrGrid')]).toEqual([MASK_APERTURE, 0.4]);
  });
});

describe('WebGLRenderer plasma panel', () => {
  const plasmaOf = (ds: Draw[]) => ds.find(d => passName(d) === 'plasma')!;

  it('is sent greys, and has no crystal or phosphor to be slow', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, plasma: true, lag: 0.5, persistence: 0.5 });
    const draws = frame();
    expect(names(draws)).toEqual(['signal', 'plasma']);
    expect([value(signalOf(draws), 'u_mono'), value(signalOf(draws), 'u_phosphor')]).toEqual([1, [1, 1, 1]]);
  });

  it('glows by the picture itself, blurred across and then down', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_LCD, plasma: true, glow: 0.5 });
    const draws = frame();
    expect(names(draws)).toEqual(['signal', 'blur', 'blur', 'plasma']);
    const signal = draws[0].framebuffer!.attachment;
    expect(draws[1].boundTextureOnUnit0).toBe(signal);
    expect(draws[2].boundTextureOnUnit0).toBe(draws[1].framebuffer!.attachment);
    expect([draws[3].boundTextureOnUnit0, draws[3].boundTextureOnUnit1]).toEqual([signal, draws[2].framebuffer!.attachment]);
  });

  it('counts its cells in the machine\'s pixels, over the part shown', () => {
    const { r, frame, look } = makeRenderer(352, 288);
    r.setViewport(16, 24, 320, 240);
    look({ mask: MASK_LCD, plasma: true });
    expect(value(plasmaOf(frame()), 'u_cells')).toEqual([320, 240]);
  });
});

describe('WebGLRenderer shades', () => {
  const NAMES = ['u_shades', 'u_shadeDither', 'u_plasma', 'u_cells', 'u_rows'];

  it('are picked before the panel is drawn, a dither dot to each of the machine\'s pixels', () => {
    const { r, frame, look } = makeRenderer(352, 288);
    r.setViewport(16, 24, 320, 240);
    r.setScale(3);
    look({ mask: MASK_LCD, shades: 4, dither: DITHER_MACHINE });
    const lcd = signalOf(frame());
    expect(NAMES.map(n => value(lcd, n))).toEqual([4, 1, 0, [320, 240], 240]);
    look({ mask: MASK_LCD, plasma: true, shades: 2 });
    const plasma = signalOf(frame());
    expect(NAMES.map(n => value(plasma, n))).toEqual([2, 0, 1, [320, 240], 240]);
  });

  it('are picked once: by the signal, or by the panel if the display does the dithering', () => {
    const { frame, look } = makeRenderer();
    for (const plasma of [false, true]) for (const dither of [DITHER_NONE, DITHER_MACHINE, DITHER_DISPLAY]) {
      look({ mask: MASK_LCD, plasma, shades: 4, dither });
      const draws = frame(), panel = draws.find(d => passName(d) === (plasma ? 'plasma' : 'panel'))!;
      const want = dither === DITHER_DISPLAY ? [0, 4] : [4, 0];
      expect([value(signalOf(draws), 'u_shades'), value(panel, 'u_shades')], `${plasma} ${dither}`).toEqual(want);
      expect(value(panel, 'u_plasma')).toBe(plasma ? 1 : 0);
    }
  });

  it('are only a flat panel\'s to run short of', () => {
    const { frame, look } = makeRenderer();
    look({ mask: MASK_APERTURE, shades: 4 });
    expect(value(signalOf(frame()), 'u_shades')).toBe(0);
  });
});

describe('WebGLRenderer signal controls', () => {
  it('detunes only a picture from the aerial', () => {
    const { frame, look } = makeRenderer();
    look({ signal: 'composite', detune: -0.5, crossTalk: 2 });
    const composite = signalOf(frame());
    expect([value(composite, 'u_detune'), value(composite, 'u_crossTalk')]).toEqual([0, 2]);
    look({ signal: 'rf', detune: -0.5 });
    expect(value(signalOf(frame()), 'u_detune')).toBe(-0.5);
  });
});

describe('WebGLRenderer dispose', () => {
  it('deletes everything it created', () => {
    const { r, mock, frame, look } = makeRenderer();
    look({ scalingMode: 5, persistence: 1, glow: 1, mask: MASK_APERTURE, maskStrength: 1 });
    frame();
    r.dispose();
    expect(new Set(mock.deleted.programs)).toEqual(new Set(mock.programs));
    expect(new Set(mock.deleted.shaders)).toEqual(new Set(mock.shaders));
    expect(new Set(mock.deleted.textures)).toEqual(new Set(mock.textures));
    expect(mock.deleted.buffers).toHaveLength(1);
    expect(mock.deleted.framebuffers).toHaveLength(6);
  });

  it('loses the context only when asked, and only acts once', () => {
    const kept = makeRenderer();
    kept.r.dispose();
    expect(kept.mock.isContextLost()).toBe(false);
    const { r, mock } = makeRenderer();
    r.dispose({ loseContext: true });
    r.dispose();
    expect(mock.isContextLost()).toBe(true);
    expect(mock.deleted.programs).toHaveLength(mock.programs.length);
  });
});
