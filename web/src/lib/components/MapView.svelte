<!--
	@component
	The map of the Belgian railways, as large as the element around it. It lives in the layout, so it
	stays loaded between pages. On the server it is only an empty area with the credit.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { MapEngine } from '#lib/map/engine.ts';
	import { paint } from '#lib/map/painter.ts';
	import { readTheme, type Theme } from '#lib/map/theme.ts';
	import { fitBelgium, Gesture, limit, move, wheelZoom, type Point, type Size, type View } from '#lib/map/view.ts';

	/** How far an arrow key moves the map, in pixels. */
	const STEP = 80;
	/** After this time, about two thirds of a zoom is done. */
	const ZOOM_EASE_MS = 60;

	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let root: HTMLElement;
	let canvas = $state<HTMLCanvasElement>();

	let ctx: CanvasRenderingContext2D | null = null;
	let engine: MapEngine | null = null;
	let theme: Theme;
	let size: Size = { w: 0, h: 0 };
	let view: View | null = null;
	/** The zoom the map is on its way to, around the point `at`. */
	let zooming: { at: Point; zoom: number } | null = null;
	const gesture = new Gesture();

	let frame = 0;
	let lastFrame = 0;

	onMount(() => {
		let gone = false;

		const observer = new ResizeObserver(() => {
			size = { w: root.clientWidth, h: root.clientHeight };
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
			if (gone) return;
			engine = loaded;
			status = 'ready';
			redraw();
		}
		load().catch(fail);

		return () => {
			gone = true;
			observer.disconnect();
			ratio.removeEventListener('change', onratio);
			cancelAnimationFrame(frame);
		};
	});

	function fail(error: unknown) {
		console.error(error);
		engine = null;
		status = 'failed';
	}

	/** Draws once, in the next frame. Everything that changes what the map shows calls this. */
	function redraw() {
		if (engine && !frame) frame = requestAnimationFrame(draw);
	}

	function draw(now: number) {
		frame = 0;
		if (!engine || !ctx || size.w === 0 || size.h === 0) return;
		view ??= fitBelgium(size);
		if (zooming) {
			view = zoomFurther(view, zooming, lastFrame ? now - lastFrame : 16);
			if (view.zoom === zooming.zoom) zooming = null;
		}
		lastFrame = zooming ? now : 0;

		// Whole device pixels, and a CSS size that is exactly as large: so nothing is stretched.
		const ratio = devicePixelRatio;
		const [width, height] = [Math.round(size.w * ratio), Math.round(size.h * ratio)];
		const { canvas } = ctx;
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		canvas.style.width = `${width / ratio}px`;
		canvas.style.height = `${height / ratio}px`;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

		try {
			paint(ctx, engine.frame(view, size.w, size.h), engine.labels, theme);
		} catch (error) {
			return fail(error);
		}
		if (zooming) redraw();
	}

	function zoomFurther(from: View, { at, zoom }: { at: Point; zoom: number }, elapsed: number): View {
		const left = (zoom - from.zoom) * Math.exp(-elapsed / ZOOM_EASE_MS);
		const done = Math.abs(left) < 0.005 || matchMedia('(prefers-reduced-motion: reduce)').matches;
		return move(from, size, at, at, done ? zoom : zoom - left);
	}

	function zoomBy(change: number, at: Point = { x: size.w / 2, y: size.h / 2 }) {
		if (!view) return;
		const { zoom } = limit({ ...view, zoom: (zooming?.zoom ?? view.zoom) + change });
		zooming = { at, zoom };
		redraw();
	}

	function moveBy(x: number, y: number) {
		if (!view) return;
		view = move(view, size, { x: 0, y: 0 }, { x, y });
		redraw();
	}

	const pointOf = (event: MouseEvent): Point => ({ x: event.offsetX, y: event.offsetY });

	function onpointerdown(event: PointerEvent) {
		if (event.button !== 0) return;
		canvas?.setPointerCapture(event.pointerId);
		gesture.down(event.pointerId, pointOf(event));
		zooming = null;
	}

	function onpointermove(event: PointerEvent) {
		const moved = gesture.move(event.pointerId, pointOf(event));
		if (!moved || !view) return;
		view = move(view, size, moved.from, moved.to, view.zoom + moved.zoom);
		redraw();
	}

	function onpointerup(event: PointerEvent) {
		// This returns the point when it was a tap and not a drag. Taps don't do anything yet.
		gesture.up(event.pointerId);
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
		const covered = matchMedia('(max-width: 767px)').matches && scrollY > 0;
		if (covered && (event.target as Element).matches(':focus-visible')) scrollTo({ top: 0 });
	}
</script>

<div class="map" bind:this={root} {onfocusin}>
	{#if status !== 'failed'}
		<!-- An application is interactive: the arrow keys, + and − are handled here. -->
		<!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
		<canvas
			bind:this={canvas}
			hidden={status !== 'ready'}
			tabindex="0"
			role="application"
			aria-label="Map of the Belgian railways. Arrow keys move it, plus and minus zoom. All information on it is also in the panel."
			{onpointerdown}
			{onpointermove}
			{onpointerup}
			onpointercancel={({ pointerId }) => gesture.cancel(pointerId)}
			{onwheel}
			{onkeydown}
		></canvas>
	{/if}

	{#if status === 'ready'}
		<div class="zoom">
			<button class="quiet" type="button" aria-label="Zoom in" onclick={() => zoomBy(1)}>+</button>
			<button class="quiet" type="button" aria-label="Zoom out" onclick={() => zoomBy(-1)}>−</button>
		</div>
	{/if}

	<div class="message" role="status">{status === 'failed' ? 'The map could not be loaded' : ''}</div>
	<noscript><p class="message">The map needs JavaScript. Everything on it is also in the panel.</p></noscript>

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
		background: rgb(255 255 255 / 0.85);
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
