import { describe, expect, test } from 'vitest';
import { decodeMap, encodeMap, type MapInput } from '../src/encode.ts';

// Every number here fits a 32-bit float exactly, so decoding gives back the same values.
const createSampleMap = (): MapInput => ({
  nodeCount: 3,
  edges: [
    {
      fromNodeNumber: 0,
      toNodeNumber: 1,
      flags: 1,
      lengthM: 1200.5,
      points: [[4, 50], [4.25, 50.5], [4.5, 51]],
    },
    {
      fromNodeNumber: 1,
      toNodeNumber: 2,
      flags: 4,
      lengthM: 80,
      points: [[4.5, 51], [4.75, 51]],
    },
  ],
  stations: [
    { position: [4, 50.125], flags: 1, rank: 12.5 },
    { position: [6, 50], flags: 0, rank: 0 },
  ],
  links: [
    { stationNumber: 0, nodeNumber: 0, lengthM: 20 },
    { stationNumber: 0, nodeNumber: 2, lengthM: 30.5 },
  ],
  towns: [{ position: [4.5, 50.75], population: 1200000 }],
  borders: [
    { kind: 0, points: [[2, 49], [7, 49], [7, 52], [2, 49]] },
    { kind: 2, points: [[4, 50], [5, 50], [4, 50]] },
  ],
});

const viewOf = (bytes: Uint8Array) => (
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
);

/** The file of the sample map, with one word changed. */
function fileWithWord(wordIndex: number, value: number): Uint8Array {
  const bytes = encodeMap(createSampleMap());
  viewOf(bytes).setUint32(wordIndex * 4, value, true);

  return bytes;
}

describe('encodeMap and decodeMap', () => {
  test('decode(encode(x)) equals x', () => {
    expect(decodeMap(encodeMap(createSampleMap()))).toEqual(createSampleMap());
  });

  test('an empty map survives too', () => {
    const emptyMap: MapInput = {
      nodeCount: 0, edges: [], stations: [], links: [], towns: [], borders: [],
    };

    expect(decodeMap(encodeMap(emptyMap))).toEqual(emptyMap);
  });

  test('header starts with 0x434D4150, 1, then the counts', () => {
    const file = viewOf(encodeMap(createSampleMap()));
    const header = Array.from({ length: 10 }, (_, i) => file.getUint32(i * 4, true));

    expect(header).toEqual([0x434d4150, 1, 3, 2, 5, 2, 2, 1, 2, 7]);
  });

  test('file length equals the sum of all sections', () => {
    const expectedWords = 10 + 2 * 6 + 5 * 2 + 2 * 4 + 2 * 3 + 1 * 3 + 2 * 3 + 7 * 2;

    expect(encodeMap(createSampleMap()).length).toBe(expectedWords * 4);
  });

  test('fields sit where the contract says', () => {
    const file = viewOf(encodeMap(createSampleMap()));
    const unsignedAt = (wordIndex: number) => file.getUint32(wordIndex * 4, true);
    const floatAt = (wordIndex: number) => file.getFloat32(wordIndex * 4, true);

    const secondEdge = {
      from: unsignedAt(16),
      to: unsignedAt(17),
      flags: unsignedAt(18),
      length: floatAt(19),
      firstPoint: unsignedAt(20),
      pointCount: unsignedAt(21),
    };

    expect(secondEdge).toEqual({
      from: 1, to: 2, flags: 4, length: 80, firstPoint: 3, pointCount: 2,
    });

    const firstPoint = [floatAt(22), floatAt(23)];
    expect(firstPoint).toEqual([4, 50]);

    const firstStation = {
      lon: floatAt(32), lat: floatAt(33), flags: unsignedAt(34), rank: floatAt(35),
    };

    expect(firstStation).toEqual({
      lon: 4, lat: 50.125, flags: 1, rank: 12.5,
    });

    const secondLink = { station: unsignedAt(43), node: unsignedAt(44), length: floatAt(45) };
    expect(secondLink).toEqual({ station: 0, node: 2, length: 30.5 });

    const town = { lon: floatAt(46), lat: floatAt(47), population: floatAt(48) };
    expect(town).toEqual({ lon: 4.5, lat: 50.75, population: 1200000 });

    const secondBorder = {
      kind: unsignedAt(52), firstPoint: unsignedAt(53), pointCount: unsignedAt(54),
    };

    expect(secondBorder).toEqual({ kind: 2, firstPoint: 4, pointCount: 3 });

    const firstBorderPoint = [floatAt(55), floatAt(56)];
    expect(firstBorderPoint).toEqual([2, 49]);
  });

  test('decodes bytes that do not start on a word boundary', () => {
    const bytes = encodeMap(createSampleMap());
    const shifted = new Uint8Array(bytes.length + 1);
    shifted.set(bytes, 1);

    expect(decodeMap(shifted.subarray(1))).toEqual(createSampleMap());
  });

  test('decodeMap refuses a wrong magic, version or length', () => {
    const wholeFile = encodeMap(createSampleMap());

    expect(() => decodeMap(fileWithWord(0, 1))).toThrow('magic');
    expect(() => decodeMap(fileWithWord(1, 2))).toThrow('version 2');

    // The header says there are 6 points instead of 5.
    expect(() => decodeMap(fileWithWord(4, 6))).toThrow('length');
    expect(() => decodeMap(wholeFile.slice(0, -4))).toThrow('length');
    expect(() => decodeMap(new Uint8Array([...wholeFile, 0]))).toThrow('length');
    expect(() => decodeMap(new Uint8Array(12))).toThrow('length');
  });

  test('decodeMap refuses indexes that point outside the file', () => {
    // The second edge has points 4 and 5, but the file only goes to 4.
    expect(() => decodeMap(fileWithWord(20, 4))).toThrow('point');
  });

  test('encodeMap refuses indexes out of range', () => {
    const wrongStart = createSampleMap();
    wrongStart.edges[0]!.fromNodeNumber = 3;
    expect(() => encodeMap(wrongStart)).toThrow('edge 0');

    const wrongEnd = createSampleMap();
    wrongEnd.edges[1]!.toNodeNumber = -1;
    expect(() => encodeMap(wrongEnd)).toThrow('edge 1');

    const wrongNode = createSampleMap();
    wrongNode.links[1]!.nodeNumber = 3;
    expect(() => encodeMap(wrongNode)).toThrow('link 1');

    const wrongStation = createSampleMap();
    wrongStation.links[0]!.stationNumber = 2;
    expect(() => encodeMap(wrongStation)).toThrow('link 0');

    const halfNode = createSampleMap();
    halfNode.links[0]!.nodeNumber = 0.5;
    expect(() => encodeMap(halfNode)).toThrow('link 0');
  });

  test('encodeMap refuses numbers that are not finite and lines without a segment', () => {
    const noNumber = createSampleMap();
    noNumber.stations[0]!.position = [Number.NaN, 50];
    expect(() => encodeMap(noNumber)).toThrow('station 0');

    const noLine = createSampleMap();
    noLine.edges[1]!.points = [[4, 50]];
    expect(() => encodeMap(noLine)).toThrow('edge 1');
  });
});
