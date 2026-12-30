import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { StationMeta } from '#lib/types.ts';
import { stationLayers, type RouteLayer } from './highlight.ts';
import RouteUpdater from './route-updater.ts';

const station = (id: string): StationMeta => ({
  id, name: id, altNames: [], lat: 50, lon: 4, onMap: true, rank: 0,
});

const engine = {
  stations: [station('a'), station('b')],
  setHighlight: vi.fn(),
  setEmphasis: vi.fn(),
};

/** A page that shows these layers. */
const pageWith = (layers: RouteLayer[], emphasisedLayerNumber: number | null = null) => ({
  subject: 'page', layers, emphasisedLayerNumber,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RouteUpdater', () => {
  it('gives the engine the layers of a page, with station numbers', () => {
    const updater = new RouteUpdater(engine);

    updater.update(pageWith(stationLayers('b')));

    expect(engine.setHighlight.mock.calls).toEqual([
      [[{ style: 10, legs: [{ allowRestricted: false, stationNumbers: [1] }] }]],
    ]);

    expect(updater.stationNumbersByLeg).toEqual([[1]]);
  });

  it('says nothing to the engine when a refresh gives the same layers', () => {
    const updater = new RouteUpdater(engine);
    updater.update(pageWith(stationLayers('b'), 0));

    updater.update(pageWith(stationLayers('b'), 0));

    expect(engine.setHighlight).toHaveBeenCalledOnce();
    expect(engine.setEmphasis).toHaveBeenCalledOnce();
  });

  it('gives the emphasis again after new layers, because the engine forgets it', () => {
    const updater = new RouteUpdater(engine);
    updater.update(pageWith(stationLayers('a'), 0));

    updater.update(pageWith(stationLayers('b'), 0));

    expect(engine.setEmphasis.mock.calls).toEqual([[0], [0]]);
  });

  it('takes the routes away when there is no page', () => {
    const updater = new RouteUpdater(engine);
    updater.update(pageWith(stationLayers('a')));

    updater.update(null);

    expect(engine.setHighlight).toHaveBeenLastCalledWith([]);
    expect(updater.stationNumbersByLeg).toEqual([]);
  });

  it('asks nothing of the engine as long as there is nothing to show', () => {
    new RouteUpdater(engine).update(null);

    expect(engine.setHighlight).not.toHaveBeenCalled();
    expect(engine.setEmphasis).not.toHaveBeenCalled();
  });
});
