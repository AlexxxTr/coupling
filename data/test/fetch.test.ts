import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchRaw, parseBelgium, parseBorders, parseTowns, parseWays, USER_AGENT } from "../src/fetch";

const dirs: string[] = [];
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "coupling-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true });
});

const overpassOk = () => Response.json({ elements: [{ type: "way", id: 1 }] });
const other = (url: string) =>
  url.endsWith(".csv") ? new Response("URI,name\nx,y\n") : Response.json({ station: [{ id: "BE.NMBS.008892007" }] });
const isOverpass = (url: string) => url.includes("interpreter");

describe("fetchRaw", () => {
  test("saves every file once and skips files that exist", async () => {
    const dir = await tempDir();
    let running = 0;
    const agents = new Set<string | null>();
    const urls: string[] = [];
    const get = async (url: string, init: RequestInit) => {
      expect(++running).toBe(1); // one query at a time
      await Bun.sleep(1);
      running--;
      urls.push(url);
      agents.add(new Headers(init.headers).get("user-agent"));
      return isOverpass(url) ? overpassOk() : other(url);
    };
    await fetchRaw(dir, { get, pauseMs: 0 });
    expect((await readdir(dir)).sort()).toEqual(
      ["borders.json", "rail.json", "stations.csv", "stations.json", "towns.json"]);
    expect([...agents]).toEqual([USER_AGENT]);
    expect(urls).toHaveLength(5);
    await fetchRaw(dir, { get, pauseMs: 0 });
    expect(urls).toHaveLength(5);
  });

  test("tries again after 429, 504 and an answer cut short by an error remark", async () => {
    const dir = await tempDir();
    const bad = [
      new Response("busy", { status: 429 }),
      new Response("timeout", { status: 504 }),
      Response.json({ elements: [{ type: "way", id: 9 }], remark: "runtime error: Query timed out" }),
    ];
    await fetchRaw(dir, {
      get: async (url) => (isOverpass(url) ? (bad.shift() ?? overpassOk()) : other(url)),
      pauseMs: 0,
    });
    expect(bad).toHaveLength(0);
    expect(await Bun.file(join(dir, "rail.json")).json()).toEqual({ elements: [{ type: "way", id: 1 }] });
  });

  test("an answer that stays bad is never saved", async () => {
    for (const body of ['{"elements":[],"remark":"runtime error: out of memory"}', '{"elements":[]}', "<html>", '{"elements":[{']) {
      const dir = await tempDir();
      await expect(fetchRaw(dir, { get: async () => new Response(body), pauseMs: 0 })).rejects.toThrow("rail.json");
      expect(await readdir(dir)).toEqual([]);
    }
  });

  test("a refused request is not repeated", async () => {
    let calls = 0;
    const get = async () => (calls++, new Response("no", { status: 403 }));
    await expect(fetchRaw(await tempDir(), { get, pauseMs: 0 })).rejects.toThrow("403");
    expect(calls).toBe(1);
  });
});

const geometry = (...points: [number, number][]) => points.map(([lon, lat]) => ({ lon, lat }));
const relation = (tags: Record<string, string>, members: Record<number, ReturnType<typeof geometry>>) => ({
  type: "relation", id: 1, tags,
  members: [
    { type: "node", ref: 5, role: "label" },
    ...Object.entries(members).map(([ref, g]) => ({ type: "way", ref: Number(ref), role: "outer", geometry: g })),
  ],
});

describe("parsers", () => {
  test("parseWays reads node ids, points and tags", () => {
    const osm = { elements: [{ type: "way", id: 7, nodes: [1, 2], geometry: geometry([4, 50], [4.1, 50]), tags: { ref: "L1" } }] };
    expect(parseWays(osm)).toEqual([{ id: 7, nodes: [1, 2], points: [[4, 50], [4.1, 50]], tags: { ref: "L1" } }]);
  });

  // West province: x 0..1; east province: x 1..2, with Brussels as a hole.
  // Way 1 is the west side, 2 the shared border, 3 the east side, 4 the hole.
  // Way 9 is the country's sea boundary, further west than the coast (way 1).
  const west = geometry([1, 0], [0, 0], [0, 1], [1, 1]);
  const shared = geometry([1, 0], [1, 1]);
  const east = geometry([1, 1], [2, 1], [2, 0], [1, 0]);
  const hole = geometry([1.4, 0.4], [1.6, 0.4], [1.5, 0.6], [1.4, 0.4]);
  const sea = geometry([1, 0], [-1, 0], [-1, 1], [1, 1]);
  const osm = {
    elements: [
      relation({ admin_level: "2" }, { 3: east, 9: sea }),
      relation({ admin_level: "6" }, { 1: west, 2: shared }),
      relation({ admin_level: "6" }, { 2: shared, 3: east, 4: hole }),
      relation({ admin_level: "4" }, { 4: hole }),
    ],
  };

  test("parseBelgium joins the country's ways into closed rings", () => {
    const rings = parseBelgium(osm);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(7);
    expect(rings[0]![0]).toEqual(rings[0]!.at(-1)!);
  });

  test("parseBelgium refuses an outline with a gap", () => {
    expect(() => parseBelgium({ elements: [relation({ admin_level: "2" }, { 3: east })] })).toThrow("closed");
  });

  test("parseBorders gives each line one kind and follows the coast", () => {
    const borders = parseBorders(osm);
    expect(borders.map((b) => b.kind)).toEqual([0, 1, 2]);
    expect(borders[0]!.points).toHaveLength(7); // ways 1 and 3, not the sea boundary
    expect(borders[0]!.points).toContainEqual([0, 0]);
    expect(borders[1]!.points).toEqual([[1, 0], [1, 1]]);
  });

  test("parseTowns prefers the English name and copes with a missing population", () => {
    const node = (tags: Record<string, string>) => ({ type: "node", id: 1, lon: 4, lat: 50, tags });
    expect(parseTowns({
      elements: [
        node({ name: "Bruxelles - Brussel", "name:en": "Brussels", population: "1 200 000" }),
        node({ name: "Aalst" }),
      ],
    })).toEqual([
      { name: "Brussels", at: [4, 50], population: 1200000 },
      { name: "Aalst", at: [4, 50], population: 0 },
    ]);
  });
});
