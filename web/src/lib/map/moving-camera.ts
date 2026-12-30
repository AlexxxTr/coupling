import { viewBetween, viewOfLegs, type FittingEngine } from './camera.ts';
import type { Shown } from './shown.svelte.ts';
import {
  limitView, moveView, type Move, type Point, type Size, type View,
} from './view.ts';

/** After this time, about two thirds of a zoom is done. */
const ZOOM_EASE_MS = 60;

/** A zoom ends when it is this close to where it goes. */
const ZOOM_TOLERANCE = 0.005;

/** How long the camera takes to go to another page's stations. */
const TRAVEL_MS = 300;

/** For the first frame of a zoom: about the time since the frame before it. */
const USUAL_FRAME_MS = 16;

/** On its way to a page's stations. The time starts with the first frame. */
interface Travel { from: View; to: View; startMs: number | null }

/** On its way to a zoom, around a point that stays where it is. */
interface ZoomTarget { point: Point; zoom: number }

/** Knows what the map shows, and moves that: for the page, or as the visitor wants. */
export default class MovingCamera {
  /** null until the first frame. */
  view: View | null = null;

  #prefersLessMotion: () => boolean;

  #size: Size = { w: 0, h: 0 };

  #isResized = false;

  #travel: Travel | null = null;

  #zoomTarget: ZoomTarget | null = null;

  #lastZoomFrameMs: number | null = null;

  /** The page that the camera was last asked to go to, and after how many searches. */
  #subject: string | null = null;

  #searchCount = 0;

  /** The camera still has to go to that page. It waits as long as the page has no stations. */
  #mustGoToPage = false;

  /** The stations the camera shows, per leg; all of Belgium when there are none. */
  #targetStationNumbersByLeg: number[][] = [];

  /** The visitor moved the map after the camera did. */
  #isMovedByVisitor = false;

  constructor(prefersLessMotion: () => boolean) {
    this.#prefersLessMotion = prefersLessMotion;
  }

  get isMoving(): boolean {
    return this.#travel !== null || this.#zoomTarget !== null;
  }

  resize(size: Size) {
    this.#size = size;
    this.#isResized = true;
  }

  /** Goes to the stations of the page, if it is another page or the visitor searched again. */
  followPage(
    shown: Shown | null,
    searchCount: number,
    stationNumbersByLeg: number[][],
    engine: FittingEngine,
  ) {
    const subject = shown?.subject ?? null;

    if (subject !== this.#subject || searchCount !== this.#searchCount) {
      this.#subject = subject;
      this.#searchCount = searchCount;
      this.#mustGoToPage = true;
    }

    const showsCountry = shown?.showsCountry ?? false;
    const hasStations = stationNumbersByLeg.some((stationNumbers) => stationNumbers.length > 0);
    if (!this.#mustGoToPage || !(showsCountry || hasStations)) return;

    this.#mustGoToPage = false;
    // Someone who looks around on the map keeps their place when they only go home.
    if (showsCountry && this.#isMovedByVisitor) return;

    this.#targetStationNumbersByLeg = stationNumbersByLeg;
    this.#isMovedByVisitor = false;
    this.#goTo(viewOfLegs(stationNumbersByLeg, engine, this.#size));
  }

  /** The view for the frame at this moment. */
  advance(nowMs: number, engine: FittingEngine): View {
    let view = this.#refitAfterResize(engine);

    if (this.#travel) {
      this.#travel.startMs ??= nowMs;
      const { from, to, startMs } = this.#travel;
      const timeShare = Math.min((nowMs - startMs) / TRAVEL_MS, 1);
      const easedShare = 1 - (1 - timeShare) ** 3;

      view = viewBetween(from, to, easedShare);
      if (timeShare === 1) this.#travel = null;
    }

    if (this.#zoomTarget) {
      const elapsedMs = this.#lastZoomFrameMs === null
        ? USUAL_FRAME_MS
        : nowMs - this.#lastZoomFrameMs;

      view = this.#zoomFurther(view, this.#zoomTarget, elapsedMs);
      if (view.zoom === this.#zoomTarget.zoom) this.#zoomTarget = null;
    }

    this.#lastZoomFrameMs = this.#zoomTarget ? nowMs : null;
    this.view = view;

    return view;
  }

  /** The visitor zooms, by default around the middle. Zooms add up while one is still going on. */
  zoomBy(levels: number, point: Point = { x: this.#size.w / 2, y: this.#size.h / 2 }) {
    if (!this.view) return;

    this.#letVisitorDecide();
    const startZoom = this.#zoomTarget?.zoom ?? this.view.zoom;
    const { zoom } = limitView({ ...this.view, zoom: startZoom + levels });
    this.#zoomTarget = { point, zoom };
  }

  /** The visitor moves the map with the pointer or the keys. */
  moveBy({ from, to, zoomChange }: Move) {
    if (!this.view) return;

    this.#letVisitorDecide();
    this.view = moveView(this.view, this.#size, from, to, this.view.zoom + zoomChange);
  }

  /** The visitor presses on the map. That only counts as moving it when it stops the camera. */
  stop() {
    this.#zoomTarget = null;
    if (this.#travel) this.#letVisitorDecide();
  }

  /** From now on the visitor decides what the map shows, until the next page. */
  #letVisitorDecide() {
    this.#travel = null;
    this.#mustGoToPage = false;
    this.#isMovedByVisitor = true;
  }

  #goTo(view: View | null) {
    if (!view) return;

    this.#zoomTarget = null;

    if (this.view && !this.#prefersLessMotion()) {
      this.#travel = { from: this.view, to: view, startMs: null };
    } else {
      this.#travel = null;
      this.view = view;
    }
  }

  /**
   * Fits the view again after a change of size, unless the visitor moved the map. That also ends a
   * travel. Returns the view for now.
   */
  #refitAfterResize(engine: FittingEngine): View {
    const mustFit = this.#isResized && !this.#isMovedByVisitor;
    this.#isResized = false;
    if (this.view && !mustFit) return this.view;

    this.#travel = null;

    return viewOfLegs(this.#targetStationNumbersByLeg, engine, this.#size)
      ?? this.view
      ?? viewOfLegs([], engine, this.#size)!;
  }

  #zoomFurther(view: View, { point, zoom }: ZoomTarget, elapsedMs: number): View {
    const levelsLeft = (zoom - view.zoom) * Math.exp(-elapsedMs / ZOOM_EASE_MS);
    const hasArrived = Math.abs(levelsLeft) < ZOOM_TOLERANCE || this.#prefersLessMotion();

    return moveView(view, this.#size, point, point, hasArrived ? zoom : zoom - levelsLeft);
  }
}
