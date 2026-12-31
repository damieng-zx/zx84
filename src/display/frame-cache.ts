function equal(a: Uint32Array | Uint8Array | Uint8ClampedArray, b: Uint32Array | Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Machines usually paint into the same array every frame. Compare the RGBA
 * words, not the array identities. Canvas can supply its ImageData as storage. */
export class FrameCache {
  private readonly saved: Uint32Array;
  private source?: Uint8Array;
  private words?: Uint32Array;
  private valid = false;

  constructor(private readonly storage: Uint8Array | Uint8ClampedArray) {
    this.saved = new Uint32Array(storage.buffer, storage.byteOffset, storage.byteLength / 4);
  }

  /** True on first use and whenever any pixel changed. */
  update(pixels: Uint8Array): boolean {
    const saved = this.saved;
    // An arbitrary byte slice need not start on a word boundary.
    if (pixels.byteOffset % 4 !== 0) {
      const bytes = this.storage;
      if (this.valid && equal(bytes, pixels)) return false;
      bytes.set(pixels);
    } else {
      if (!this.words || pixels !== this.source) {
        this.source = pixels;
        this.words = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength / 4);
      }
      const words = this.words;
      if (this.valid && equal(saved, words)) return false;
      saved.set(words);
    }
    this.valid = true;
    return true;
  }
}
