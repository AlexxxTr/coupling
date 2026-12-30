<!--
  @component
  The map of the Belgian railways, as large as the element around it. It lives in the layout, so it
  stays loaded between pages. On the server it is only an empty area with the credit.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { MapEngine } from '#lib/map/engine.ts';
  import MovingCamera from '#lib/map/moving-camera.ts';
  import { paint } from '#lib/map/painter.ts';
  import RouteUpdater from '#lib/map/route-updater.ts';
  import type { Shown } from '#lib/map/shown.svelte.ts';
  import { readTheme, type Theme } from '#lib/map/theme.ts';
  import {
    Gesture, wheelZoomChange, type Point, type Size,
  } from '#lib/map/view.ts';
  import type { StationRef } from '#lib/types.ts';

  /** How far an arrow key moves the map, in pixels. */
  const KEY_STEP_PX = 80;
  const LOAD_TIMEOUT_MS = 30_000;
  const DESCRIPTION = 'Map of the Belgian railways. Arrow keys move it, plus and minus zoom. All information on it is also in the panel.';

  interface Props {
    /** What the page wants to see, or null when it has nothing for the map. */
    shown: Shown | null;
    /** When this changes, the camera goes to the page's stations again. */
    searchCount: number;
    /** The visitor clicked or tapped a station. */
    onchoose: (station: StationRef) => void;
  }

  let { shown, searchCount, onchoose }: Props = $props();

  /** 'waiting' is for the server, and for browsers without JavaScript. */
  let status = $state<'waiting' | 'loading' | 'ready' | 'failed'>('waiting');
  let root: HTMLElement;
  let canvas = $state<HTMLCanvasElement>();

  let canvasContext: CanvasRenderingContext2D | null = null;
  let theme: Theme;
  let engine: MapEngine | null = null;
  let routeUpdater: RouteUpdater | null = null;
  let size: Size = { w: 0, h: 0 };
  const camera = new MovingCamera(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const gesture = new Gesture();

  /** What the page wants to see since the last change. The next frame follows it. */
  let wanted: { shown: Shown | null; searchCount: number } = { shown: null, searchCount: 0 };

  /** Where the mouse is on the map, when no button is pressed. */
  let mousePoint: Point | null = null;
  let isMouseOverStation = $state(false);

  /** Something changed since the last time the map was drawn. */
  let mustDraw = false;

  /** The frame that the browser was asked for, or 0. */
  let frameRequestId = 0;

  function fail(error: unknown) {
    console.error(error);
    engine = null;
    status = 'failed';
  }

  function scheduleFrame() {
    // eslint-disable-next-line @typescript-eslint/no-use-before-define -- a circle: it calls this
    if (engine && !frameRequestId) frameRequestId = requestAnimationFrame(onFrame);
  }

  /** Draws once, in the next frame. Everything that changes what the map shows calls this. */
  function redraw() {
    mustDraw = true;
    scheduleFrame();
  }

  /**
   * Calls `onchange` when the browser's zoom changes, or the window goes to another screen. Returns
   * how to stop that.
   */
  function watchPixelRatio(onchange: () => void): () => void {
    const aborter = new AbortController();

    // A query only tells that the ratio is no longer the old one, so each change needs a new query.
    const watchCurrentRatio = () => {
      const query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);

      const onRatioChange = () => {
        watchCurrentRatio();
        onchange();
      };

      query.addEventListener('change', onRatioChange, { once: true, signal: aborter.signal });
    };

    watchCurrentRatio();

    return () => aborter.abort();
  }

  onMount(() => {
    let isGone = false;

    const sizeObserver = new ResizeObserver(() => {
      size = { w: root.clientWidth, h: root.clientHeight };
      camera.resize(size);
      redraw();
    });

    sizeObserver.observe(root);

    const stopWatchingPixelRatio = watchPixelRatio(redraw);

    async function load() {
      // We never read the canvas, but this makes the browser paint without the graphics card. That
      // is up to three times faster here: thousands of short, thin lines are what a card is bad at.
      canvasContext = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
      if (!canvasContext) throw new Error('This browser has no 2D canvas');

      // The browser may still drop the picture, for example to save memory.
      canvasContext.canvas.addEventListener('contextrestored', redraw);
      theme = readTheme();

      const loadedEngine = await MapEngine.load();
      if (isGone || status === 'failed') return;

      engine = loadedEngine;
      routeUpdater = new RouteUpdater(loadedEngine);
      status = 'ready';
      redraw();
    }

    status = 'loading';

    const loadTimer = setTimeout(
      () => fail(new Error('Loading the map takes too long')),
      LOAD_TIMEOUT_MS,
    );

    load()
      .catch(fail)
      .finally(() => clearTimeout(loadTimer));

    return () => {
      isGone = true;
      clearTimeout(loadTimer);
      sizeObserver.disconnect();
      stopWatchingPixelRatio();
      cancelAnimationFrame(frameRequestId);
    };
  });

  $effect(() => {
    wanted = { shown, searchCount };
    redraw();
  });

  /** Makes the canvas as large as the map, in whole device pixels, and scales it to CSS pixels. */
  function fitCanvas(context: CanvasRenderingContext2D) {
    const { canvas: canvasElement } = context;
    const pixelRatio = devicePixelRatio;
    const width = Math.round(size.w * pixelRatio);
    const height = Math.round(size.h * pixelRatio);

    if (canvasElement.width !== width || canvasElement.height !== height) {
      canvasElement.width = width;
      canvasElement.height = height;
    }

    // A CSS size that is exactly as large, so nothing is stretched.
    canvasElement.style.width = `${width / pixelRatio}px`;
    canvasElement.style.height = `${height / pixelRatio}px`;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function draw(nowMs: number) {
    if (!engine || !routeUpdater || !canvasContext || size.w === 0 || size.h === 0) return;

    routeUpdater.update(wanted.shown);
    camera.followPage(wanted.shown, wanted.searchCount, routeUpdater.stationNumbersByLeg, engine);
    const view = camera.advance(nowMs, engine);

    fitCanvas(canvasContext);
    paint(canvasContext, engine.frame(view, size.w, size.h), engine.labels, theme);

    if (camera.isMoving) redraw();
  }

  const pointOf = (event: MouseEvent): Point => ({ x: event.offsetX, y: event.offsetY });

  function stationAt({ x, y }: Point): StationRef | null {
    if (!engine || !camera.view) return null;

    const stationNumber = engine.hitTest(camera.view, size.w, size.h, x, y);
    return stationNumber === null ? null : engine.stations[stationNumber]!;
  }

  function onFrame(nowMs: number) {
    frameRequestId = 0;

    try {
      if (mustDraw) {
        mustDraw = false;
        draw(nowMs);
      }

      // Also when the map moved and the mouse didn't.
      isMouseOverStation = !!mousePoint && !!stationAt(mousePoint);
    } catch (error) {
      fail(error);
    }
  }

  function zoomBy(levels: number, point?: Point) {
    camera.zoomBy(levels, point);
    redraw();
  }

  function moveBy(x: number, y: number) {
    camera.moveBy({ from: { x: 0, y: 0 }, to: { x, y }, zoomChange: 0 });
    redraw();
  }

  function followMouse(event: PointerEvent) {
    const isHovering = event.pointerType === 'mouse' && event.buttons === 0;
    mousePoint = isHovering ? pointOf(event) : null;
    scheduleFrame();
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;

    canvas?.setPointerCapture(event.pointerId);
    gesture.down(event.pointerId, pointOf(event));
    camera.stop();
  }

  function onpointermove(event: PointerEvent) {
    followMouse(event);
    const move = gesture.move(event.pointerId, pointOf(event));
    if (!move) return;

    camera.moveBy(move);
    redraw();
  }

  function onpointerup(event: PointerEvent) {
    followMouse(event);
    const tapPoint = gesture.up(event.pointerId);
    if (!tapPoint) return;

    try {
      const station = stationAt(tapPoint);
      if (station) onchoose(station);
    } catch (error) {
      fail(error);
    }
  }

  function onwheel(event: WheelEvent) {
    // Also when the map can't zoom any further: otherwise the page would scroll or zoom.
    event.preventDefault();
    if (event.deltaY !== 0) zoomBy(wheelZoomChange(event, size.h), pointOf(event));
  }

  const KEY_ACTIONS: Record<string, () => void> = {
    ArrowLeft: () => moveBy(KEY_STEP_PX, 0),
    ArrowRight: () => moveBy(-KEY_STEP_PX, 0),
    ArrowUp: () => moveBy(0, KEY_STEP_PX),
    ArrowDown: () => moveBy(0, -KEY_STEP_PX),
    '+': () => zoomBy(1),
    '=': () => zoomBy(1), // the same key as +, without Shift
    '-': () => zoomBy(-1),
  };

  function onkeydown(event: KeyboardEvent) {
    // With these keys it is a command to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!Object.hasOwn(KEY_ACTIONS, event.key)) return;

    KEY_ACTIONS[event.key]!();
    event.preventDefault();
  }

  /** On a narrow screen the sheet may lie over the map: scroll it away for keyboard users. */
  function onfocusin(event: FocusEvent) {
    const isMapCovered = matchMedia('(max-width: 767px)').matches && window.scrollY > 0;
    const isKeyboardFocus = (event.target as Element).matches(':focus-visible');
    if (isMapCovered && isKeyboardFocus) window.scrollTo({ top: 0 });
  }
</script>

<div class="map" bind:this={root} {onfocusin}>
  {#if status !== 'failed'}
    <!-- An application is interactive: the arrow keys, + and − are handled here. -->
    <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
    <canvas
      bind:this={canvas}
      class={{ clickable: isMouseOverStation }}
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
        mousePoint = null;
        scheduleFrame();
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
