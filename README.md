# Coupling

A website that shows Belgian trains (NMBS only) on a map.

- Click a station, or search for it, to see its departures and arrivals.
- Choose a train to see its stops in a list and its route on the map, in red. Outside the map's area the route goes on as a dashed line.
- Fill in from, to and a time to see up to six journeys, each in its own colour, with their changes and stops. "Earlier" and "Later" show more. Each journey has a link to book it on the NMBS website.

Everything on the map is also in the panel beside it, which works without JavaScript and with only a keyboard.

## Use cases

As a user, I want an intuitive user interface that is accessible and easy to navigate.
As a user, I want to see the route of a specific train, overlaid on a Belgian map.
As a user, I want my journey to be visualized so I can see where I will go and what layovers I have.

## Requirements

The map should be a minimally rendered map of Belgium, it should not have too many details, but the railroads should be clear.
If only a single train is selected, its route should be highlighted in red, and a list of stations should be shown.
If a route has been entered (to and from) all possible routes should be displayed that are available that selected day, with clear color coding.

The site differs from that last point on purpose: it shows up to six journeys from a chosen time, and "Earlier" and "Later" lead to the others.

## Running it

You need Docker with Compose.

```sh
docker compose up --build --detach
```

The site is then on http://localhost:3000. Set `COUPLING_PORT` for another port. The first build downloads about 150 MB of tools to build the map engine; later builds reuse them. The server needs internet access for the train times, which come from iRail.

To stop it: `docker compose down`.

## Before putting it on the internet

The site is made to run on your own computer or network. For everyone to use it, these still need to be done:

- **Limit requests per visitor**, at the proxy or in the app. The whole site shares 3 requests per second to iRail, so one visitor who asks for many different trains can now block the train data for all others. In the app this needs the visitor's own address. Behind a proxy, set adapter-node's [`ADDRESS_HEADER`](https://svelte.dev/docs/kit/adapter-node) for that (such as `X-Forwarded-For`, with `XFF_DEPTH` for the number of proxies), or everyone seems to be the proxy. Only set it when visitors can't get around the proxy: they could then make up an address.
- **Add a Content-Security-Policy.** It has to allow WebAssembly for the map (`script-src 'self' 'wasm-unsafe-eval'`) and SvelteKit's own inline script, which its `csp` option takes care of. The other security headers are set in `web/src/hooks.server.ts`, but only for pages. Files such as the scripts and the map get none, so let the proxy add `X-Content-Type-Options: nosniff` to those.
- **Use HTTPS**, at the proxy: the container only speaks HTTP.
- **Run one container only.** The cache and the limit on requests to iRail live in its memory, so a second one would double the requests.

`web/static/robots.txt` asks search engines to stay away from the pages that ask iRail for data. That stops nobody who ignores it.

## Refreshing the map data

Tracks, stations, towns and borders are stored in `web/static/map`. To make them again from the newest data:

```sh
rm -rf data/raw                      # or only the files to download again
docker compose run --build --rm data # downloads, checks and writes map.bin and map-meta.json
docker compose up --build --detach   # the map is part of the image, so build that again
```

If a check fails, the old map files stay as they are.

## Developing

| Folder | What is in it |
|---|---|
| `data/` | Script that turns OpenStreetMap and iRail data into the map files (TypeScript, Node) |
| `engine/` | Map engine: decides what to draw and finds the routes (Blood, compiled to WebAssembly). `src/` has one folder per concern; `exports.blood` is what the website calls |
| `web/` | The website (SvelteKit) |

You need Node 22.19 or newer, and [bun](https://bun.sh) to install the packages and start the scripts.

The map engine, `web/static/map/engine.wasm`, isn't in git. Build it first, and again after a change in `engine/`. This needs [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) and Clang 16 or newer:

```sh
engine/build.sh
```

Without Blood, take it from the Docker build:

```sh
docker build --target engine --tag coupling-engine .
docker run --rm coupling-engine cat /engine.wasm > web/static/map/engine.wasm
```

Then start the site in `web/`:

```sh
bun install
bun run dev
```

### Tests

```sh
(cd data && bun install && bun run check && bun run test)
(cd engine && blood test .)
cd web
bun run check
bun run test
bunx playwright install chromium # once
bun run test:e2e                 # in a browser, with a stand-in for iRail
../scripts/docker-smoke.sh       # builds the image and checks that it works
```

Unit tests never use the network. Requests go through [undici](https://undici.nodejs.org), whose `MockAgent` gives the answers. A request that a test has no answer for makes it fail, and so does a call to Node's built-in `fetch`: see `test/network.ts` in `data/` and `web/`.

### Code style

All TypeScript follows the [Airbnb style guide](https://github.com/airbnb/javascript), also inside the `.svelte` files. Deprecated features are errors. Names say what a value is, without abbreviations or single letters, and blank lines separate the steps. ESLint checks what a rule can see of that, for the whole project at once, from the main folder:

```sh
bun install       # once, and also in data/ and web/
bun run lint      # about 20 seconds, no warnings allowed
bun run lint:fix  # repairs what can be repaired automatically
```

The few exceptions are in `eslint.config.js`, each with its reason. To leave the big reformatting out of `git blame`: `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/) (ODbL). That also goes for `map.bin` and `map-meta.json`, which are made from it.
- Train times and the station list come from [iRail](https://irail.be). Coupling is not connected to iRail or NMBS.
