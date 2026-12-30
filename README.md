# Coupling

This project is about visualizing belgian train journeys - NMBS only for now.
Upon entering the site, you will see a visual representation of the stations in Belgium.
When clicking on a station, you can see the current trains that are deperating and arriving.

Selecting a specific train lays out the route in a red line.

You will also be able to select a to and from station and the routes that you can take, when they are and what stops they have will also appear on the map.
Once you have decided on a route, you will be able to go to the NMBS website to book said tickets.

## Stack

This will use the [iRail](https://docs.irail.be/#top) API, this to enable easy of use.
The rendering of the map will be done in web-assambly, compiled from the blood-lang programming language
The user-interface will be created using SvelteKit and will use mostly server-side rendering. 

## Use cases

As a user, I want an intuitive user-iterface that is accessible and easy to navigate.
As a user, I want to see the route of a specific train, overlayed on a Belgian map.
As a user, I want my journey to be visualized so I can see where I will go and what layovers I have.

## Requirements

The map should be a minimally rendered map of Belgium, it should not have to many details, but the railroads should be clear.
If only a single train is selected, it's route should be highlighted in red, and a list of stations should be shown.
If a route has been entered (to and from) all possible routes should be displayed that are available that selected day, with clear color coding.

## Running it

With Docker:

```sh
docker compose up --build --detach
```

The site is then on http://localhost:3000. Set `COUPLING_PORT` for another port. The first build downloads the Blood toolchain (150 MB) and Clang to build the map engine; later builds reuse them.

`scripts/docker-smoke.sh` builds the image and checks that it works.

### Refreshing the map data

```sh
rm -r data/raw                     # or only the files to download again
docker compose run --rm data       # writes map.bin and map-meta.json in web/static/map
docker compose up --build --detach # the map is part of the image
```

## Developing

The map engine, `web/static/map/engine.wasm`, isn't in git. Build it first, and again after a change in `engine/`:

```sh
engine/build.sh # needs Blood 0.0.28 and Clang 16 or newer
```

Without Blood, take it from the Docker build:

```sh
docker build --target engine --tag coupling-engine .
docker run --rm coupling-engine cat /engine.wasm > web/static/map/engine.wasm
```

Then, in `web/`:

```sh
bun install
bun run dev
bun run test
bun run check
bunx playwright install chromium # once
bun run test:e2e
```
