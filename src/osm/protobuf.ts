/**
 * Just enough of the Protocol Buffers wire format to read OSM PBF files:
 * varints (up to 2^53, which covers every OSM id), zig-zag signed varints,
 * length-delimited fields, and packed repeated fields.
 */

export const WIRE_VARINT = 0;
export const WIRE_FIXED64 = 1;
export const WIRE_BYTES = 2;
export const WIRE_FIXED32 = 5;

export class ProtoReader {
  readonly buf: Uint8Array;
  pos: number;
  readonly end: number;

  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.pos = start;
    this.end = end;
  }

  get done(): boolean {
    return this.pos >= this.end;
  }

  /** Unsigned varint as a JavaScript number (exact below 2^53). */
  varint(): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.end) throw new Error('Truncated varint');
      const b = this.buf[this.pos++] as number;
      result += (b & 0x7f) * mul;
      if (b < 0x80) return result;
      mul *= 128;
    }
    throw new Error('Varint too long');
  }

  /** Signed varint in zig-zag encoding (sint32 / sint64). */
  svarint(): number {
    const n = this.varint();
    // Zig-zag decode without 32-bit bit operations, so 64-bit values stay exact.
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
  }

  /** Signed varint in two's complement (int32 / int64). */
  int(): number {
    const n = this.varint();
    return n >= 2 ** 63 ? n - 2 ** 64 : n;
  }

  /** Start and end offsets of a length-delimited field. */
  span(): [number, number] {
    const len = this.varint();
    const start = this.pos;
    this.pos += len;
    if (this.pos > this.end) throw new Error('Truncated field');
    return [start, this.pos];
  }

  bytes(): Uint8Array {
    const [s, e] = this.span();
    return this.buf.subarray(s, e);
  }

  string(): string {
    return new TextDecoder().decode(this.bytes());
  }

  /** Read a field key: [field number, wire type]. */
  key(): [number, number] {
    const k = this.varint();
    return [Math.floor(k / 8), k % 8];
  }

  skip(wire: number): void {
    switch (wire) {
      case WIRE_VARINT:
        this.varint();
        break;
      case WIRE_FIXED64:
        this.pos += 8;
        break;
      case WIRE_BYTES:
        this.span();
        break;
      case WIRE_FIXED32:
        this.pos += 4;
        break;
      default:
        throw new Error(`Unsupported wire type ${wire}`);
    }
  }

  /**
   * A repeated numeric field, whether it was written packed (one
   * length-delimited run) or as separate entries.
   */
  repeated(wire: number, read: (r: ProtoReader) => number, out: number[]): void {
    if (wire === WIRE_BYTES) {
      const [s, e] = this.span();
      const sub = new ProtoReader(this.buf, s, e);
      while (!sub.done) out.push(read(sub));
    } else {
      out.push(read(this));
    }
  }
}

export const readVarint = (r: ProtoReader): number => r.varint();
export const readSVarint = (r: ProtoReader): number => r.svarint();
export const readInt = (r: ProtoReader): number => r.int();
