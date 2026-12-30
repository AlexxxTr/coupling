// The Blood engine as WebAssembly: its functions, and passing data in and out of its memory.

interface Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  /** 0 when there is no memory left. */
  blood_alloc(bytes: number, align: number): number;
  blood_free(at: number, bytes: number): void;
  // Every array is two arguments: its address and its length.
  eng_init(
    words: number,
    wordCount: number,
    floats: number,
    floatCount: number,
    widths: number,
    widthCount: number,
  ): bigint;
  eng_frame(
    hd: bigint,
    cx: number,
    cy: number,
    zoom: number,
    w: number,
    h: number,
    out: number,
    length: number,
  ): number;
  eng_hit_test(
    hd: bigint,
    cx: number,
    cy: number,
    zoom: number,
    w: number,
    h: number,
    x: number,
    y: number,
  ): number;
  eng_set_highlight(hd: bigint, words: number, length: number): number;
  eng_set_emphasis(hd: bigint, layer: number): number;
  eng_fit(
    hd: bigint,
    stations: number,
    length: number,
    w: number,
    h: number,
    padding: number,
    out: number,
    outLength: number,
  ): number;
}

/** 16 MB. No real frame comes near it, so something is wrong. */
const MAX_FRAME_WORDS = 2 ** 22;
/** From eng_frame: the buffer is too small. From eng_set_highlight: the words make no sense. */
export const REFUSED = 0xffffffff;

/** WebAssembly gives every 32-bit number as a signed one. */
// eslint-disable-next-line no-bitwise -- the only operator that reads the same bits as unsigned
export const toUnsigned = (number: number) => number >>> 0;

/** One wasm instance with the map in it. After a trap it can't be used any more. */
export default class Instance {
  readonly calls: Exports;

  readonly handle: bigint;

  #frame: { at: number; words: number };

  constructor(
    module: WebAssembly.Module,
    map: Uint32Array,
    labelWidths: Float32Array,
    frameWords: number,
  ) {
    this.calls = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    const { __wasm_call_ctors: callConstructors } = this.calls;
    callConstructors();
    // The same bytes twice: the engine reads them both as u32 and as f32.
    this.handle = this.lend(map, (words, count) => this.lend(labelWidths, (widths, widthCount) => (
      this.calls.eng_init(words, count, words, count, widths, widthCount)
    )));
    if (this.handle === 0n) throw new Error('The engine refused map.bin');
    this.#frame = { at: this.alloc(frameWords * 4), words: frameWords };
  }

  alloc(bytes: number): number {
    const at = toUnsigned(this.calls.blood_alloc(bytes, 16));
    if (at === 0) throw new Error('The engine is out of memory');
    return at;
  }

  /** Copies an array into the engine's memory for one call. */
  lend<T>(data: Uint32Array | Float32Array, call: (at: number, length: number) => T): T {
    const bytes = Math.max(data.byteLength, 4);
    const at = this.alloc(bytes);
    const source = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    new Uint8Array(this.calls.memory.buffer, at).set(source);
    const result = call(at, data.length);
    // Not in `finally`: after a trap this traps too, which would hide the first error.
    this.calls.blood_free(at, bytes);
    return result;
  }

  /** Lets `write` fill the frame buffer, with a larger one as long as it is too small. */
  fill(write: (at: number, words: number) => number): Float32Array {
    for (;;) {
      const { at, words } = this.#frame;
      const written = toUnsigned(write(at, words));
      // A new view every time: when the memory grows, the old ones are cut off.
      if (written !== REFUSED) return new Float32Array(this.calls.memory.buffer, at, written);
      if (words * 2 > MAX_FRAME_WORDS) throw new Error('The frame does not fit in any buffer');
      this.calls.blood_free(at, words * 4);
      this.#frame = { at: this.alloc(words * 8), words: words * 2 };
    }
  }
}
