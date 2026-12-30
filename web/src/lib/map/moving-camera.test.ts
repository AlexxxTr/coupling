import { describe, expect, it } from 'vitest';
import type { StationMeta } from '#lib/types.ts';
import MovingCamera from './moving-camera.ts';
import { fitBelgium, type View } from './view.ts';

const SIZE = { w: 800, h: 600 };
const COUNTRY_VIEW = fitBelgium(SIZE);

const station = (id: string): StationMeta => ({
  id, name: id, altNames: [], lat: 50.5, lon: 4.5, onMap: true, rank: 0,
});

/** What the engine answers for station 0 and for station 1. */
const STATION_VIEWS: View[] = [
  { cx: 0.512, cy: 0.335, zoom: 12 },
  { cx: 0.513, cy: 0.336, zoom: 11 },
];

const engine = {
  stations: [station('a'), station('b')],
  fit: ([stationNumber]: number[]) => STATION_VIEWS[stationNumber!]!,
};

const HOME_PAGE = { subject: 'home', layers: [], showsCountry: true };
const PAGE_A = { subject: 'station a', layers: [] };
const PAGE_B = { subject: 'station b', layers: [] };

function createCamera({ prefersLessMotion = false } = {}) {
  const camera = new MovingCamera(() => prefersLessMotion);
  camera.resize(SIZE);

  return camera;
}

/** A camera that has arrived at station a. */
function createCameraAtStation(options = {}) {
  const camera = createCamera(options);
  camera.followPage(PAGE_A, 0, [[0]], engine);
  camera.advance(0, engine);

  return camera;
}

describe('following the page', () => {
  it('shows Belgium when there is no page', () => {
    expect(createCamera().advance(0, engine)).toEqual(COUNTRY_VIEW);
  });

  it('starts at the stations of the first page, without a move', () => {
    const camera = createCameraAtStation();

    expect(camera.view).toEqual(STATION_VIEWS[0]);
    expect(camera.isMoving).toBe(false);
  });

  it('travels to the next page in 300 ms from the first frame', () => {
    const camera = createCameraAtStation();

    camera.followPage(PAGE_B, 0, [[1]], engine);

    expect(camera.advance(1000, engine)).toEqual(STATION_VIEWS[0]);

    const { zoom } = camera.advance(1150, engine);
    expect(zoom).toBeLessThan(12);
    expect(zoom).toBeGreaterThan(11);
    expect(camera.advance(1300, engine)).toEqual(STATION_VIEWS[1]);
    expect(camera.isMoving).toBe(false);
  });

  it('goes there at once for who prefers less motion', () => {
    const camera = createCameraAtStation({ prefersLessMotion: true });

    camera.followPage(PAGE_B, 0, [[1]], engine);

    expect(camera.advance(1000, engine)).toEqual(STATION_VIEWS[1]);
  });

  it('waits for a page that has no stations yet', () => {
    const camera = createCameraAtStation();

    camera.followPage(PAGE_B, 0, [], engine);
    expect(camera.isMoving).toBe(false);

    camera.followPage(PAGE_B, 0, [[1]], engine);
    expect(camera.isMoving).toBe(true);
  });

  it('stays where the visitor went, until another page or a new search', () => {
    const camera = createCameraAtStation();
    camera.moveBy({ from: { x: 0, y: 0 }, to: { x: 80, y: 0 }, zoomChange: 0 });

    camera.followPage(PAGE_A, 0, [[0]], engine);
    expect(camera.isMoving).toBe(false);

    camera.followPage(PAGE_A, 1, [[0]], engine);
    expect(camera.isMoving).toBe(true);
  });

  it('goes home only when the visitor did not move the map', () => {
    const untouchedCamera = createCameraAtStation();
    const movedCamera = createCameraAtStation();
    movedCamera.moveBy({ from: { x: 0, y: 0 }, to: { x: 80, y: 0 }, zoomChange: 0 });

    untouchedCamera.followPage(HOME_PAGE, 0, [], engine);
    movedCamera.followPage(HOME_PAGE, 0, [], engine);

    expect(untouchedCamera.isMoving).toBe(true);
    expect(movedCamera.isMoving).toBe(false);
  });
});

describe('a change of size', () => {
  const SMALL_SIZE = { w: 400, h: 300 };

  it('fits the view again', () => {
    const camera = createCamera();
    camera.advance(0, engine);

    camera.resize(SMALL_SIZE);

    expect(camera.advance(16, engine)).toEqual(fitBelgium(SMALL_SIZE));
  });

  it('keeps the view of a visitor who moved the map', () => {
    const camera = createCameraAtStation();
    camera.moveBy({ from: { x: 0, y: 0 }, to: { x: 80, y: 0 }, zoomChange: 0 });
    const viewBefore = camera.view;

    camera.resize(SMALL_SIZE);

    expect(camera.advance(16, engine)).toEqual(viewBefore);
  });
});

describe('the visitor', () => {
  it('zooms in steps that add up, and ends exactly there', () => {
    const camera = createCameraAtStation();

    camera.zoomBy(0.5);
    camera.zoomBy(0.5);

    const { zoom } = camera.advance(0, engine);

    expect(zoom).toBeGreaterThan(12);
    expect(zoom).toBeLessThan(13);
    expect(camera.advance(1000, engine).zoom).toBe(13);
    expect(camera.isMoving).toBe(false);
  });

  it('can do nothing before the first frame', () => {
    const camera = createCamera();

    camera.zoomBy(1);
    camera.moveBy({ from: { x: 0, y: 0 }, to: { x: 80, y: 0 }, zoomChange: 0 });

    expect(camera.advance(0, engine)).toEqual(COUNTRY_VIEW);
  });

  it('stops the camera on its way by pressing, which counts as moving the map', () => {
    const camera = createCameraAtStation();
    camera.followPage(PAGE_B, 0, [[1]], engine);
    camera.advance(1000, engine);
    const { zoom } = camera.advance(1100, engine);

    camera.stop();
    camera.followPage(HOME_PAGE, 0, [], engine);

    expect(camera.isMoving).toBe(false);
    expect(camera.advance(1200, engine).zoom).toBe(zoom);
  });

  it('a press on a map that stands still does not count as moving it', () => {
    const camera = createCameraAtStation();

    camera.stop();
    camera.followPage(HOME_PAGE, 0, [], engine);

    expect(camera.isMoving).toBe(true);
  });
});
