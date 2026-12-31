# Coupling — design

Date: 2026-12-30 · Status: approved

## Intent

Coupling is a website for looking at Belgian (NMBS/SNCB) train travel on a map.
You open it and see a simple, recognisable map of Belgium with its railway
lines and stations. From there you can:

1. Click a station and see the trains leaving and arriving there now.
2. Pick a train and see its route drawn in red along the real tracks, with its
   list of stops.
3. Enter a from and to station and a date and time, and see the next few
   journeys. Each journey is drawn on the map in its own colour, with its
   changes and stops. "Earlier" and "Later" buttons load more, and each
   journey links to the NMBS website to book.

Why: it makes a journey easy to understand at a glance (where you go, where
you change). It's also a real project for the Blood language, which runs the
map in the browser as WebAssembly.

## Goals

- A map that's minimal but clearly Belgium: country outline, province borders,
  town names and the railway lines in their real shape, simplified.
- Smooth zoom and pan (mouse, trackpad, touch). The detail adjusts to the zoom
  level: big towns at country level, smaller towns and station names when
  zoomed in.
- Station departures and arrivals, a single train's route, and from/to journey
  search, all as described in Intent.
- Accessible and easy to use. Everything shown on the map is also available
  as plain lists that work with a keyboard and a screen reader. The map adds
  to the lists; it never replaces them.
- Being kind to iRail. All requests go through our server, with an
  identifying User-Agent and a short cache, and we never fetch in bulk.

## Non-goals (v1)

- Operators other than NMBS (De Lijn, STIB, TEC, international operators).
- Booking or payment inside Coupling. We only link out to NMBS.
- Showing a whole day of journeys for a from/to pair at once.
- Live train positions moving on the map.
- Reducing what the browser has to download (tiling, streaming, slimmer data
  files) and drawing with WebGL. Both are planned for later; v1 loads the
  whole simplified network as one file and paints it with Canvas2D.
- User accounts and saved journeys.

## Anti-goals (a failure even if it works)

- Too much load on iRail: request storms, polling for each user, or fetching a
  whole day of data.
- A map so busy you can't read it (too much detail or too many overlapping
  colours).
- A map you can only use with a mouse, or a site where the map is the only way
  to get the information.

## Constraints

- **Data source: iRail** (`https://api.irail.be/v1/…`; checked and working).
  We use `stations`, `liveboard`, `vehicle` and `connections`. iRail asks
  for at most about 3 requests per second and a User-Agent that identifies
  us. Each `connections` request returns a handful of journeys, starting at
  a given time.
- **iRail has no track shapes.** Railway lines, province borders and towns
  come from OpenStreetMap and are prepared ahead of time (see Map data).
- **The map engine is Blood compiled to WebAssembly.** The browser does the
  painting.
- **The interface is SvelteKit, mostly rendered on the server.**
- **Blood is at version 0.0.28.** A throwaway spike (notes on notebook page
  `coupling-blood-spike`; code in /tmp/coupling-spike) showed that the
  engine works:
  - Size: the wasm file is about 30 KB (13 KB gzipped).
  - Speed with 200k points: about 0.6 ms per frame for the engine at country
    zoom, plus about 1.8 ms for Canvas2D to paint it.
  - Hit-testing (finding what was clicked) takes under 1 ms.

  Rules that come out of the spike:
  - JS must create a fresh view of wasm memory on every call, because the
    memory can grow.
  - The engine's state lives in a `std.hot` box. To write into the output
    buffer, take the state out of the box, render, then put it back. A
    `try_with_box` callback can't write to it.
  - Exported functions must be listed in `ffi.symbols` in `package.blood`.
  - Any trap breaks the instance for good. JS keeps the source data so it
    can throw the instance away and start a new one.

## Approaches considered

How the work is split between Blood and the browser:

- **A. Blood draws every pixel**, and JS copies the image to the canvas. This
  is the purest "rendered in WebAssembly", but it means writing smooth line
  drawing and text drawing in a very young language. Rejected: a big detour
  for no gain the user would notice.
- **B. Blood is the map engine and the browser paints. Chosen.** Blood holds
  all the map data and does the work: converting coordinates, zoom and pan,
  choosing the detail for each zoom level, skipping what's off-screen,
  deciding which labels fit, working out what was clicked, and drawing
  routes along the tracks. For each frame it outputs a compact draw list,
  which a thin JS layer paints with Canvas2D.
- **C. Like B, but the graphics card paints (WebGL).** Fastest, but it needs
  much more setup code and text is awkward. Postponed to the later work on
  browser load. Switching only means replacing the painting layer.

From/to search: "whole day" (many requests, heavy caching, crowded map) or
"from a chosen time, plus earlier/later". The user chose **from a chosen
time**: it's quick, gentle on iRail, and keeps the map readable.

Track shapes: a schematic map (straight lines between stations) or real
OpenStreetMap geometry. The user chose **real geometry, simplified**.

## Design

### Parts

```
data/      one-off prep: OSM + iRail stations -> map data files (committed)
engine/    Blood package -> engine.wasm (map engine, approach B)
web/       SvelteKit app: pages, server routes talking to iRail, map component
```

### Map data (prepared once, re-run by hand when the network changes)

- **Railway lines:** OSM ways with `railway=rail` and `usage=main|branch`
  (no sidings, yards or service tracks), inside Belgium. Lines that cross the
  border are cut off a little past it. The prep simplifies each line
  (Douglas–Peucker or similar) and joins the pieces into a **track graph**:
  the nodes are junctions and stations, and each edge has its polyline
  shape.
- **Stations:** the iRail station list (id, name, coordinates). Each station
  is snapped to the nearest track node. The prep reports any station that
  ends up too far from a track.
- **Province borders:** OSM `boundary=administrative` at the province level,
  plus the country outline and the Brussels region, all simplified.
- **Towns:** OSM `place=city|town` (and `village` only if it reads well),
  with population, so labels can be ranked by importance.
- **Output:** one compact binary file for the engine (the format is up to
  the builder; it should be versioned) plus a small station index for the
  web app (id → name, coordinates). Both are committed, and the app serves
  them as static files.

### Map engine (Blood → wasm)

It holds the loaded data and exposes a small API of `@export` functions,
called from JS:

- `init(data) -> handle`, `free(handle)`
- `frame(handle, view, out) -> bytes`. The view is centre, zoom, size and
  pixel ratio. The engine works out the frame: Web Mercator projection,
  skipping what's off-screen, detail for the zoom level, label placement
  without overlaps (towns ranked by population, station names only when
  zoomed in), and the highlight layers. It writes a draw list with style
  ids, not colours. JS turns the style ids into colours, so the theme
  stays in CSS and JS.
- `hit_test(handle, x, y) -> station id or none`. It ignores anything
  further than a touch-friendly distance away.
- `set_highlight(handle, layers)`. Each layer is a list of station ids in
  order plus a style id: red for a single train, and one palette colour
  per journey or per leg. The engine draws each layer along the track graph
  (shortest path between consecutive stops). If no path is found, it draws
  a straight dashed segment instead. Each layer also says which kind of
  train it is. The high-speed lines L1 and L3 can only be used by
  international and high-speed trains, so a normal IC train isn't drawn on
  them. L2 and L4 are open to every train, because ordinary ICs really do
  run on them (checked in OSM: Oostende–Eupen uses L2). Small mix-ups between parallel tracks are fine (they look
  the same on screen). Following OSM route relations exactly is out of
  scope. When several journeys share a stretch
  of track, their lines are drawn side by side with a small offset, not on
  top of each other.
- `fit(handle, station ids, size) -> view`, so the app can zoom the map to
  fit a route.

JS keeps the view state (it handles pointer and wheel events, then calls
`frame` inside `requestAnimationFrame`). It also rebuilds the instance if a
trap happens.

### Web app (SvelteKit)

There's one screen: the map, with a side panel (a bottom sheet on mobile).
The panel's content comes from the URL, so every state can be shared and
works on reload:

| URL | Panel shows | Map shows |
|---|---|---|
| `/` | Station search box, from/to form | Whole network |
| `/station/[id]` | Departures / arrivals tabs, with time, destination, platform and delay | Station centred, zoomed in |
| `/train/[id]?date=` | The train's stops, with times, delays and cancellations | Route in red, zoomed to fit |
| `/journey?from=&to=&date=&time=` | The next few journeys: departure, arrival, duration, number of changes, legs. Earlier/later buttons. A "Book at NMBS" link on each | Each journey in its own colour |

- Pages are rendered on the server: the panel arrives with its data already
  filled in, and the lists work without JavaScript. The map loads on the
  client only.
- Clicking a station on the map takes you to `/station/[id]`. Clicking a
  train in a list takes you to `/train/[id]`. Hovering over or focusing a
  journey in the list emphasises it on the map.
- Server routes are the only code that talks to iRail. They:
  - send a User-Agent that identifies Coupling, with a contact address:
    `Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)`,
    set in one config value
  - cache answers in memory (liveboard: about 30 s; vehicle: about 30 s;
    connections: about 60 s). The station list is not asked for here: it is
    part of `map-meta.json`, a static file made by the data script
  - merge identical requests that are already in progress
  - stay under a global limit of about 3 requests per second, and serve
    stale data or a friendly message when over it. Stale data has a maximum
    age: 15 minutes for liveboards, 60 minutes for vehicles and connections
- Liveboards refresh only while the page is open and visible, about once a
  minute, plus a manual "refresh" button.
- **Colours:** red is reserved for a single train. Each journey gets one
  colour (one per journey, not per leg), from a palette that people with
  colour blindness can tell apart (6 colours), and the list shows the same
  colour next to each journey. The map only draws the journeys currently
  in the list (at most 6). Earlier/later replaces that set; it doesn't add
  to it. Changes are marked with a ring on the station. When a journey is
  hovered or focused, it's drawn on top and the others fade.
- **Trains outside Belgium:** foreign stops (Lille, Roosendaal, Maastricht,
  Luxembourg…) appear in the lists and can be searched like any station.
  The map covers Belgium plus a margin of about 15 km. Outside the map
  data, a route is drawn as a dashed straight line to the foreign station,
  with its name at the end.
- **Accessibility:** the station search works fully with a keyboard. The
  lists use proper semantic markup. The map has a text alternative (the
  panel), visible focus outlines, and keyboard pan and zoom (arrow keys and
  +/-).

## Decided by the user

- Real track shapes from OSM, simplified; province borders and towns for
  recognisability.
- Zoom and pan are required.
- From/to shows journeys from a chosen time, with earlier/later, not the
  whole day.
- Approach B for the engine.
- Browser-load optimisation and WebGL come later.
- The Blood/wasm risk was to be removed before committing. Done (spike: GO).

## My calls (please check)

- Three folders (`data/`, `engine/`, `web/`) in one repo, using bun.
- The prepared map data is committed, not generated at build time.
- Runs in Docker (the user's choice; no hosting provider yet). A
  `docker compose` setup with one `web` container: SvelteKit adapter-node
  serving the pages, the iRail server routes, the map data and
  `engine.wasm`. One container means the in-memory cache and the global
  iRail limit just work. Running several replicas would need a shared cache
  and limiter (Redis), which is out of scope for v1.
- The Docker image is built in stages. If the Blood toolchain installs
  cleanly inside a build stage, `engine.wasm` is compiled there. Otherwise
  `engine.wasm` is built locally and committed, and the image just copies
  it. Data prep (OSM download, osmium) runs as an optional one-off
  container, not as part of the app image.
- The interface is in English for v1, with station names as iRail's English
  names.
- The "Book at NMBS" link opens the NMBS ticket search, filled in with the
  stations and the day. The address we know has no field for the time. For a
  station without an international number it opens just the NMBS website.
- Liveboard: refreshes about once a minute while visible, plus a manual
  refresh.
- Single-train routing: shortest path through the track graph, with
  L1 and L3 only for international and high-speed trains. It isn't
  exact line-by-line routing.
- Journey colours: one per journey; only the current list (at most 6) is
  drawn; the hovered or focused journey is emphasised.
- Foreign stations: listed and searchable; drawn as a dashed line outside
  the Belgian map data.

## Left to the builder

- The binary data format, the draw-list encoding, and which tool the data
  prep uses (Overpass or a Geofabrik extract with osmium; any scripting
  language).
- The simplification tolerances and zoom thresholds for labels, tuned by eye.
- The exact cache times and the limiter implementation.
- The test setup: `blood test` for the engine (projection, hit-test,
  routing along the graph), unit tests for the server routes against
  recorded iRail responses, and a few browser end-to-end checks.
