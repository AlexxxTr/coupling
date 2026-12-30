<!--
  @component
  The map of the Belgian railways, as large as the element around it. It lives in the layout, so it
  stays loaded between pages. On the server it is only an empty area with the credit.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { between, cameraFor } from '#lib/map/camera.ts';
  import { MapEngine } from '#lib/map/engine.ts';
  import { toEngineLayers } from '#lib/map/highlight.ts';
  import { paint } from '#lib/map/painter.ts';
  import type { Shown } from '#lib/map/shown.svelte.ts';
  import { readTheme, type Theme } from '#lib/map/theme.ts';
  import {
    Gesture, limit, move, wheelZoom, type Point, type Size, type View,
  } from '#lib/map/view.ts';
  import type { StationRef } from '#lib/types.ts';

  /** How far an arrow key moves the map, in pixels. */
  const STEP = 80;
  /** After this time, about two thirds of a zoom is done. */
  const ZOOM_EASE_MS = 60;
  /** How long the camera takes to go to another page's stations. */
  const TRAVEL_MS = 300;
  const LOAD_TIMEOUT_MS = 30_000;
  const DESCRIPTION = 'Map of the Belgian railways. Arrow keys move it, plus and minus zoom. All information on it is also in the panel.';

  interface Props {
    /** What the page wants to see, or null when it has nothing for the map. */
    shown: Shown | null;
    /** When this changes, the camera goes to the page's stations again. */
    searches: number;
    /** The visitor clicked or tapped a station. */
    onchoose: (station: StationRef) => void;
  }
  let { shown, searches, onchoose }: Props = $props();

  /** 'waiting' is for the server, and for browsers without JavaScript. */
  let status = $state<'waiting' | 'loading' | 'ready' | 'failed'>('waiting');
  let root: HTMLElement;
  let canvas = $state<HTMLCanvasElement>();

  let ctx: CanvasRenderingContext2D | null = null;
  let engine: MapEngine | null = null;
  let theme: Theme;
  let size: Size = { w: 0, h: 0 };
  let view: View | null = null;
  /** The zoom the map is on its way to, around the point `at`. */
  let zooming: { at: Point; zoom: number } | null = null;
  /** The camera on its way to a page's stations. It starts with the first frame. */
  let travel: { from: View; to: View; start: number | null } | null = null;
  const gesture = new Gesture();

  /** Each station's index in the engine, by its id. */
  let positions = new Map<string, number>();
  /** What the page wants to see since the last change. */
  let wanted: { shown: Shown | null; searches: number } = { shown: null, searches: 0 };
  /**
   * What the engine draws now: the page's own layers, the stations of every leg and the layers as
   * text.
   */
  const drawn = {
    from: null as Shown['layers'] | null,
    routes: [] as number[][],
    text: '[]',
    emphasis: null as number | null,
  };
  /** The page that the camera was last asked to go to, and after how many searches. */
  let place: string | null = null;
  let searched = 0;
  /** The camera still has to go to that page. It has to wait when the page has no stations yet. */
  let due = false;
  /** The stations the camera shows, per leg; all of Belgium when there are none. */
  let target: number[][] = [];
  /** The visitor moved the map after the camera did. */
  let touched = false;
  let resized = false;

  /** Where the mouse is on the map, when no button is pressed. */
  let mouse: Point | null = null;
  let overStation = $state(false);

  /** Something changed since the last time the map was drawn. */
  let dirty = false;
  let frame = 0;
  let lastFrame = 0;

  function fail(error: unknown) {
    console.error(error);
    engine = null;
    status = 'failed';
  }

  function schedule() {
    // eslint-disable-next-line @typescript-eslint/no-use-before-define -- a circle: it calls this
    if (engine && !frame) frame = requestAnimationFrame(update);
  }

  /** Draws once, in the next frame. Everything that changes what the map shows calls this. */
  function redraw() {
    dirty = true;
    schedule();
  }

  onMount(() => {
    let gone = false;

    const observer = new ResizeObserver(() => {
      size = { w: root.clientWidth, h: root.clientHeight };
      resized = true;
      redraw();
    });
    observer.observe(root);

    // The pixel ratio changes with the browser's zoom, and between screens. A query only tells
    // that it is no longer the old one, so each change needs a new query.
    let ratio: MediaQueryList;
    const onratio = () => {
      ratio?.removeEventListener('change', onratio);
      ratio = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      ratio.addEventListener('change', onratio);
      redraw();
    };
    onratio();

    async function load() {
      // We never read the canvas, but this makes the browser paint without the graphics card. That
      // is up to three times faster here: thousands of short, thin lines are what a card is bad at.
      ctx = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
      if (!ctx) throw new Error('This browser has no 2D canvas');
      // The browser may still drop the picture, for example to save memory.
      ctx.canvas.addEventListener('contextrestored', redraw);
      theme = readTheme();
      const loaded = await MapEngine.load();
      if (gone || status === 'failed') return;
      engine = loaded;
      positions = new Map(engine.stations.map(({ id }, i) => [id, i]));
      status = 'ready';
      redraw();
    }
    status = 'loading';
    const timeout = setTimeout(
      () => fail(new Error('Loading the map takes too long')),
      LOAD_TIMEOUT_MS,
    );
    load()
      .catch(fail)
      .finally(() => clearTimeout(timeout));

    return () => {
      gone = true;
      clearTimeout(timeout);
      observer.disconnect();
      ratio.removeEventListener('change', onratio);
      cancelAnimationFrame(frame);
    };
  });

  $effect(() => {
    wanted = { shown, searches };
    redraw();
  });

  const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function goTo(to: View | null) {
    if (!to) return;
    zooming = null;
    travel = view && !lessMotion() ? { from: view, to, start: null } : null;
    if (!travel) view = to;
  }

  /** From now on the visitor decides what the map shows, until the next page. */
  function takeOver() {
    travel = null;
    due = false;
    touched = true;
  }

  /**
   * Gives the engine what the page wants to see, and sends the camera there if it is another page.
   */
  function follow(mapEngine: MapEngine) {
    const { shown: page } = wanted;
    const from = page?.layers ?? null;
    if (from !== drawn.from) {
      const layers = toEngineLayers(from ?? [], positions);
      const text = JSON.stringify(layers);
      drawn.from = from;
      drawn.routes = layers.flatMap(({ legs }) => legs.map((leg) => leg.stations));
      // After a refresh, it is nearly always the same.
      if (text !== drawn.text) {
        mapEngine.setHighlight(layers);
        drawn.text = text;
        drawn.emphasis = null;
      }
    }
    const emphasis = page?.emphasis ?? null;
    if (emphasis !== drawn.emphasis) {
      mapEngine.setEmphasis(emphasis);
      drawn.emphasis = emphasis;
    }

    if ((page?.place ?? null) !== place || wanted.searches !== searched) {
      place = page?.place ?? null;
      searched = wanted.searches;
      due = true;
    }
    if (due && (page?.country || drawn.routes.some((route) => route.length > 0))) {
      due = false;
      // Someone who looks around on the map keeps their place when they only go home.
      if (page?.country && touched) return;
      target = drawn.routes;
      touched = false;
      goTo(cameraFor(target, mapEngine, size));
    }
  }

  function zoomFurther(
    from: View,
    { at, zoom }: { at: Point; zoom: number },
    elapsed: number,
  ): View {
    const left = (zoom - from.zoom) * Math.exp(-elapsed / ZOOM_EASE_MS);
    const done = Math.abs(left) < 0.005 || lessMotion();
    return move(from, size, at, at, done ? zoom : zoom - left);
  }

  function draw(now: number) {
    if (!engine || !ctx || size.w === 0 || size.h === 0) return;
    follow(engine);
    if (!view || (resized && !touched)) {
      travel = null;
      view = cameraFor(target, engine, size) ?? view ?? cameraFor([], engine, size)!;
    }
    resized = false;
    if (travel) {
      travel.start ??= now;
      const share = Math.min((now - travel.start) / TRAVEL_MS, 1);
      view = between(travel.from, travel.to, 1 - (1 - share) ** 3);
      if (share === 1) travel = null;
    }
    if (zooming) {
      view = zoomFurther(view, zooming, lastFrame ? now - lastFrame : 16);
      if (view.zoom === zooming.zoom) zooming = null;
    }
    lastFrame = zooming ? now : 0;

    // Whole device pixels, and a CSS size that is exactly as large: so nothing is stretched.
    const ratio = devicePixelRatio;
    const [width, height] = [Math.round(size.w * ratio), Math.round(size.h * ratio)];
    const { canvas: sheet } = ctx;
    if (sheet.width !== width || sheet.height !== height) {
      sheet.width = width;
      sheet.height = height;
    }
    sheet.style.width = `${width / ratio}px`;
    sheet.style.height = `${height / ratio}px`;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    paint(ctx, engine.frame(view, size.w, size.h), engine.labels, theme);
    if (zooming || travel) redraw();
  }

  const pointOf = (event: MouseEvent): Point => ({ x: event.offsetX, y: event.offsetY });

  function stationAt({ x, y }: Point): StationRef | null {
    if (!engine || !view) return null;
    const index = engine.hitTest(view, size.w, size.h, x, y);
    return index === null ? null : engine.stations[index]!;
  }

  function update(now: number) {
    frame = 0;
    try {
      if (dirty) {
        dirty = false;
        draw(now);
      }
      // Also when the map moved and the mouse didn't.
      overStation = !!mouse && !!stationAt(mouse);
    } catch (error) {
      fail(error);
    }
  }

  function zoomBy(change: number, at: Point = { x: size.w / 2, y: size.h / 2 }) {
    if (!view) return;
    takeOver();
    const { zoom } = limit({ ...view, zoom: (zooming?.zoom ?? view.zoom) + change });
    zooming = { at, zoom };
    redraw();
  }

  function moveBy(x: number, y: number) {
    if (!view) return;
    takeOver();
    view = move(view, size, { x: 0, y: 0 }, { x, y });
    redraw();
  }

  function followMouse(event: PointerEvent) {
    mouse = event.pointerType === 'mouse' && event.buttons === 0 ? pointOf(event) : null;
    schedule();
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    canvas?.setPointerCapture(event.pointerId);
    gesture.down(event.pointerId, pointOf(event));
    zooming = null;
    // Pressing also stops the camera on its way. Only then does a press count as moving the map.
    if (travel) takeOver();
  }

  function onpointermove(event: PointerEvent) {
    followMouse(event);
    const moved = gesture.move(event.pointerId, pointOf(event));
    if (!moved || !view) return;
    takeOver();
    view = move(view, size, moved.from, moved.to, view.zoom + moved.zoom);
    redraw();
  }

  function onpointerup(event: PointerEvent) {
    followMouse(event);
    const tap = gesture.up(event.pointerId);
    if (!tap) return;
    try {
      const station = stationAt(tap);
      if (station) onchoose(station);
    } catch (error) {
      fail(error);
    }
  }

  function onwheel(event: WheelEvent) {
    // Also when the map can't zoom any further: otherwise the page would scroll or zoom.
    event.preventDefault();
    if (event.deltaY !== 0) zoomBy(wheelZoom(event, size.h), pointOf(event));
  }

  function onkeydown(event: KeyboardEvent) {
    // With these keys it is a command to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowLeft') moveBy(STEP, 0);
    else if (event.key === 'ArrowRight') moveBy(-STEP, 0);
    else if (event.key === 'ArrowUp') moveBy(0, STEP);
    else if (event.key === 'ArrowDown') moveBy(0, -STEP);
    else if (event.key === '+' || event.key === '=') zoomBy(1);
    else if (event.key === '-') zoomBy(-1);
    else return;
    event.preventDefault();
  }

  /** On a narrow screen the sheet may lie over the map: scroll it away for keyboard users. */
  function onfocusin(event: FocusEvent) {
    const covered = matchMedia('(max-width: 767px)').matches && window.scrollY > 0;
    if (covered && (event.target as Element).matches(':focus-visible')) window.scrollTo({ top: 0 });
  }
</script>

<div class="map" bind:this={root} {onfocusin}>
  {#if status !== 'failed'}
    <!-- An application is interactive: the arrow keys, + and − are handled here. -->
    <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
    <canvas
      bind:this={canvas}
      class={{ clickable: overStation }}
      hidden={status !== 'ready'}
      tabindex="0"
      role="application"
      aria-label={DESCRIPTION}
      {onpointerdown}
      {onpointermove}
      {onpointerup}
      onpointercancel={({ pointerId }) => gesture.cancel(pointerId)}
      onlostpointercapture={({ pointerId }) => gesture.cancel(pointerId)}
      onpointerleave={() => {
        mouse = null;
        schedule();
      }}
      {onwheel}
      {onkeydown}
    ></canvas>
  {/if}

  {#if status === 'ready'}
    <div class="zoom">
      <button class="quiet" type="button" aria-label="Zoom in" onclick={() => zoomBy(1)}>+</button>
      <button
        class="quiet"
        type="button"
        aria-label="Zoom out"
        onclick={() => zoomBy(-1)}
      >−</button>
    </div>
  {/if}

  <div class="message" role="status">
    {#if status === 'loading'}
      Loading map…
    {:else if status === 'failed'}
      The map could not be loaded
    {/if}
  </div>
  <noscript>
    <p class="message">The map needs JavaScript. Everything on it is also in the panel.</p>
  </noscript>

  <a class="credit" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
</div>

<style>
  .map {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  canvas {
    display: block;
    cursor: grab;
    /* Fingers move the map here and scroll the page everywhere else. */
    touch-action: none;
    -webkit-tap-highlight-color: transparent;
  }

  canvas[hidden] {
    display: none;
  }

  canvas.clickable {
    cursor: pointer;
  }

  canvas:active {
    cursor: grabbing;
  }

  canvas:focus-visible {
    outline-offset: -3px;
  }

  .zoom {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    display: grid;
    gap: 0.5rem;
  }

  .zoom button {
    width: 44px;
    padding: 0;
    border-color: var(--control-line);
    font-size: 1.4rem;
    line-height: 1;
    touch-action: manipulation;
  }

  .message {
    position: absolute;
    top: 50%;
    left: 50%;
    width: max-content;
    max-width: calc(100% - 2rem);
    transform: translate(-50%, -50%);
    color: var(--ink-soft);
    text-align: center;
  }

  .credit {
    position: absolute;
    right: 0;
    bottom: 0;
    padding: 0.15rem 0.5rem;
    border-top-left-radius: var(--radius);
    background: var(--map-credit);
    color: var(--ink);
    font-size: 0.75rem;
  }

  /* The sheet slides over the map from below, so the credit goes to the top. */
  @media (max-width: 767px) {
    .credit {
      inset: 0 auto auto 0;
      border-radius: 0 0 var(--radius) 0;
    }
  }
</style>
