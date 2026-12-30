import { describe, expect, test } from 'vitest';
import { decodeMap, encodeMap, type MapInput } from '../src/encode.ts';

// Every number here fits a 32-bit float exactly, so decoding gives back the same values.
const sample = (): MapInput => ({
  nodeCount: 3,
  edges: [
    {
      from: 0, to: 1, flags: 1, lengthM: 1200.5, points: [[4, 50], [4.25, 50.5], [4.5, 51]],
    },
    {
      from: 1, to: 2, flags: 4, lengthM: 80, points: [[4.5, 51], [4.75, 51]],
    },
  ],
  stations: [
    { at: [4, 50.125], flags: 1, rank: 12.5 },
    { at: [6, 50], flags: 0, rank: 0 },
  ],
  links: [{ station: 0, node: 0, lengthM: 20 }, { station: 0, node: 2, lengthM: 30.5 }],
  towns: [{ at: [4.5, 50.75], population: 1200000 }],
  borders: [
    { kind: 0, points: [[2, 49], [7, 49], [7, 52], [2, 49]] },
    { kind: 2, points: [[4, 50], [5, 50], [4, 50]] },
  ],
});
const words = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

describe('encodeMap and decodeMap', () => {
  test('decode(encode(x)) equals x', () => {
    expect(decodeMap(encodeMap(sample()))).toEqual(sample());
  });

  test('an empty map survives too', () => {
    const empty: MapInput = {
      nodeCount: 0, edges: [], stations: [], links: [], towns: [], borders: [],
    };
    expect(decodeMap(encodeMap(empty))).toEqual(empty);
  });

  test('header starts with 0x434D4150, 1, then the counts', () => {
    const view = words(encodeMap(sample()));
    const header = Array.from({ length: 10 }, (_, i) => view.getUint32(i * 4, true));
    expect(header).toEqual([0x434d4150, 1, 3, 2, 5, 2, 2, 1, 2, 7]);
  });

  test('file length equals the sum of all sections', () => {
    const sections = 10 + 2 * 6 + 5 * 2 + 2 * 4 + 2 * 3 + 1 * 3 + 2 * 3 + 7 * 2;
    expect(encodeMap(sample()).length).toBe(sections * 4);
  });

  test('fields sit where the contract says', () => {
    const view = words(encodeMap(sample()));
    const u = (word: number) => view.getUint32(word * 4, true);
    const f = (word: number) => view.getFloat32(word * 4, true);
    // second edge: from, to, flags, length, firstPoint, pointCount
    expect([u(16), u(17), u(18), f(19), u(20), u(21)]).toEqual([1, 2, 4, 80, 3, 2]);
    expect([f(22), f(23)]).toEqual([4, 50]); // first point
    expect([f(32), f(33), u(34), f(35)]).toEqual([4, 50.125, 1, 12.5]); // first station
    expect([u(43), u(44), f(45)]).toEqual([0, 2, 30.5]); // second link
    expect([f(46), f(47), f(48)]).toEqual([4.5, 50.75, 1200000]); // town
    expect([u(52), u(53), u(54)]).toEqual([2, 4, 3]); // second border: kind, firstPoint, pointCount
    expect([f(55), f(56)]).toEqual([2, 49]); // first border point
  });

  test('decodes bytes that do not start on a word boundary', () => {
    const bytes = encodeMap(sample());
    const shifted = new Uint8Array(bytes.length + 1);
    shifted.set(bytes, 1);
    expect(decodeMap(shifted.subarray(1))).toEqual(sample());
  });

  test('decodeMap refuses a wrong magic, version or length', () => {
    const changed = (word: number, value: number) => {
      const bytes = encodeMap(sample());
      words(bytes).setUint32(word * 4, value, true);
      return bytes;
    };
    expect(() => decodeMap(changed(0, 1))).toThrow('magic');
    expect(() => decodeMap(changed(1, 2))).toThrow('version 2');
    expect(() => decodeMap(changed(4, 6))).toThrow('length');
    expect(() => decodeMap(encodeMap(sample()).slice(0, -4))).toThrow('length');
    expect(() => decodeMap(new Uint8Array([...encodeMap(sample()), 0]))).toThrow('length');
    expect(() => decodeMap(new Uint8Array(12))).toThrow('length');
  });

  test('decodeMap refuses indexes that point outside the file', () => {
    const bytes = encodeMap(sample());
    words(bytes).setUint32(20 * 4, 4, true); // second edge: points 4 and 5 of 5
    expect(() => decodeMap(bytes)).toThrow('point');
  });

  test('encodeMap refuses indexes out of range', () => {
    const wrongStart = sample();
    wrongStart.edges[0]!.from = 3;
    expect(() => encodeMap(wrongStart)).toThrow('edge 0');

    const wrongEnd = sample();
    wrongEnd.edges[1]!.to = -1;
    expect(() => encodeMap(wrongEnd)).toThrow('edge 1');

    const wrongNode = sample();
    wrongNode.links[1]!.node = 3;
    expect(() => encodeMap(wrongNode)).toThrow('link 1');

    const wrongStation = sample();
    wrongStation.links[0]!.station = 2;
    expect(() => encodeMap(wrongStation)).toThrow('link 0');

    const halfNode = sample();
    halfNode.links[0]!.node = 0.5;
    expect(() => encodeMap(halfNode)).toThrow('link 0');
  });

  test('encodeMap refuses numbers that are not finite and lines without a segment', () => {
    const noNumber = sample();
    noNumber.stations[0]!.at = [Number.NaN, 50];
    expect(() => encodeMap(noNumber)).toThrow('station 0');
    const noLine = sample();
    noLine.edges[1]!.points = [[4, 50]];
    expect(() => encodeMap(noLine)).toThrow('edge 1');
  });
});
