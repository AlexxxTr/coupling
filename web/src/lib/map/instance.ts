// The Blood engine as WebAssembly: its functions, and passing data in and out of its memory.

interface WasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  /** Gives an address, or 0 when there is no memory left. */
  blood_alloc(byteCount: number, alignment: number): number;
  blood_free(address: number, byteCount: number): void;
  // Every array is two arguments: its address and its length.
  eng_init(
    wordsAddress: number,
    wordCount: number,
    floatsAddress: number,
    floatCount: number,
    labelWidthsAddress: number,
    labelWidthCount: number,
  ): bigint;
  eng_frame(
    handle: bigint,
    cx: number,
    cy: number,
    zoom: number,
    w: number,
    h: number,
    outAddress: number,
    outLength: number,
  ): number;
  eng_hit_test(
    handle: bigint,
    cx: number,
    cy: number,
    zoom: number,
    w: number,
    h: number,
    x: number,
    y: number,
  ): number;
  eng_set_highlight(handle: bigint, wordsAddress: number, wordCount: number): number;
  eng_set_emphasis(handle: bigint, layerNumber: number): number;
  eng_fit(
    handle: bigint,
    stationNumbersAddress: number,
    stationCount: number,
    w: number,
    h: number,
    padding: number,
    outAddress: number,
    outLength: number,
  ): number;
}

/** 16 MB. No real frame comes near it, so something is wrong. */
const MAX_FRAME_WORDS = 2 ** 22;
const BYTES_PER_WORD = 4;

/** What the engine's largest numbers need. */
const ALIGNMENT_BYTES = 16;

/** From eng_frame: the buffer is too small. From eng_set_highlight: the words make no sense. */
export const REFUSED = 0xffffffff;

/** WebAssembly gives every 32-bit number as a signed one. */
// eslint-disable-next-line no-bitwise -- the only operator that reads the same bits as unsigned
export const toUnsigned = (number: number) => number >>> 0;

/** One wasm instance with the map in it. After a trap it can't be used any more. */
export default class EngineInstance {
  readonly wasmExports: WasmExports;

  readonly handle: bigint;

  #frameBuffer: { address: number; wordCount: number };

  constructor(
    module: WebAssembly.Module,
    mapWords: Uint32Array,
    labelWidths: Float32Array,
    frameWordCount: number,
  ) {
    this.wasmExports = new WebAssembly.Instance(module, {}).exports as unknown as WasmExports;
    const { __wasm_call_ctors: callConstructors } = this.wasmExports;
    callConstructors();

    this.handle = this.lend(mapWords, (mapAddress, mapWordCount) => (
      this.lend(labelWidths, (widthsAddress, widthCount) => (
        this.wasmExports.eng_init(
          // The same bytes twice: the engine reads them both as u32 and as f32.
          mapAddress,
          mapWordCount,
          mapAddress,
          mapWordCount,
          widthsAddress,
          widthCount,
        )
      ))
    ));

    if (this.handle === 0n) throw new Error('The engine refused map.bin');

    this.#frameBuffer = this.#allocateFrameBuffer(frameWordCount);
  }

  /** Copies an array into the engine's memory for one call. */
  lend<Result>(
    data: Uint32Array | Float32Array,
    call: (address: number, length: number) => Result,
  ): Result {
    const byteCount = Math.max(data.byteLength, BYTES_PER_WORD);
    const address = this.#allocate(byteCount);
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    new Uint8Array(this.wasmExports.memory.buffer, address).set(bytes);

    const result = call(address, data.length);

    // Not in `finally`: after a trap this traps too, which would hide the first error.
    this.wasmExports.blood_free(address, byteCount);

    return result;
  }

  /**
   * Lets `writeFrame` fill the frame buffer, with a larger one as long as it is too small.
   * `writeFrame` returns how many words it wrote.
   */
  fillFrame(writeFrame: (address: number, wordCount: number) => number): Float32Array {
    for (;;) {
      const { address, wordCount } = this.#frameBuffer;
      const writtenWordCount = toUnsigned(writeFrame(address, wordCount));

      // A new view every time: when the memory grows, the old ones are cut off.
      if (writtenWordCount !== REFUSED) {
        return new Float32Array(this.wasmExports.memory.buffer, address, writtenWordCount);
      }

      if (wordCount * 2 > MAX_FRAME_WORDS) {
        throw new Error('The frame does not fit in any buffer');
      }

      this.wasmExports.blood_free(address, wordCount * BYTES_PER_WORD);
      this.#frameBuffer = this.#allocateFrameBuffer(wordCount * 2);
    }
  }

  /** Returns the address of the new piece of memory. */
  #allocate(byteCount: number): number {
    const address = toUnsigned(this.wasmExports.blood_alloc(byteCount, ALIGNMENT_BYTES));
    if (address === 0) throw new Error('The engine is out of memory');

    return address;
  }

  #allocateFrameBuffer(wordCount: number) {
    return { address: this.#allocate(wordCount * BYTES_PER_WORD), wordCount };
  }
}
