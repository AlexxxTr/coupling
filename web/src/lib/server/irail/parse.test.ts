import { describe, expect, it } from 'vitest';
import { recorded } from '../../../../test/irail.ts';
import UnavailableError from './unavailable-error.ts';
import { parseBoard, parseJourneys, parseTrain } from './parse.ts';

// Tests reach into raw iRail JSON
type RawJson = any;

/** A recorded answer as an object, new every time: tests change it. */
const recordedJson = (fixtureName: string): RawJson => JSON.parse(recorded(fixtureName));

const GHENT = { id: '008892007', name: 'Ghent-Sint-Pieters' };
const BRUSSELS_SOUTH = { id: '008814001', name: 'Brussels-South/Brussels-Midi' };
const BRUSSELS_NORTH = { id: '008812005', name: 'Brussels-North' };
const LIEGE = { id: '008841004', name: 'Liège-Guillemins' };

describe('parseBoard', () => {
  it('reads recorded departures', () => {
    const board = parseBoard(recordedJson('liveboard-ghent-departures'), 'departure');

    expect(board).toHaveLength(10);

    expect(board[0]).toEqual({
      trainId: 'P8972',
      trainName: 'P 8972',
      other: { id: '008895505', name: 'Geraardsbergen' },
      time: 1798645020,
      delayMin: 0,
      platform: '10',
      cancelled: false,
    });

    expect(board[2]).toMatchObject({ trainId: 'S53666', trainName: 'S53 666' });
  });

  it('reads recorded arrivals, with delays in minutes', () => {
    const board = parseBoard(recordedJson('liveboard-ghent-arrivals'), 'arrival');

    expect(board.map((entry) => entry.delayMin)).toEqual([0, 3, 1, 0, 0, 1, 0, 8, 0, 3]);
    expect(board[0]?.other).toEqual(LIEGE);
  });

  const readEditedBoard = () => parseBoard(recordedJson('edited-liveboard-cancelled-early-unknown-platform'), 'departure');

  it('delay -60 gives 0', () => {
    expect(readEditedBoard()[0]?.delayMin).toBe(0);
  });

  it('platform ? gives null', () => {
    expect(readEditedBoard()[1]?.platform).toBeNull();
  });

  it('canceled "1" gives cancelled true', () => {
    expect(readEditedBoard().map((entry) => entry.cancelled)).toEqual([false, true, false]);
  });

  it('an empty board gives an empty list', () => {
    expect(parseBoard(recordedJson('liveboard-empty'), 'departure')).toEqual([]);
  });

  it.each([
    ['absent list', { version: '1.4' }],
    ['null', { departures: null }],
    ['null inside', { departures: { number: '0', departure: null } }],
    ['empty string', { departures: '' }],
  ])('%s gives an empty list', (_, body) => {
    expect(parseBoard(body, 'departure')).toEqual([]);
  });

  it('a single object instead of a list gives one entry', () => {
    const body = recordedJson('liveboard-ghent-departures');
    [body.departures.departure] = body.departures.departure;

    expect(parseBoard(body, 'departure')).toHaveLength(1);
  });

  it('a bare array instead of the list object is the list itself', () => {
    const body = recordedJson('liveboard-ghent-departures');
    body.departures = body.departures.departure;

    expect(parseBoard(body, 'departure')).toHaveLength(10);
  });

  it('a missing or blank platform gives null', () => {
    const body = recordedJson('edited-liveboard-cancelled-early-unknown-platform');
    delete body.departures.departure[0].platform;
    body.departures.departure[1].platform = '';

    expect(parseBoard(body, 'departure').map((entry) => entry.platform)).toEqual([null, null, '5']);
  });

  it('keeps the odd 7-digit station id as it is', () => {
    const body = recordedJson('liveboard-ghent-departures');
    body.departures.departure[0].stationinfo.id = 'BE.NMBS.8814217';

    expect(parseBoard(body, 'departure')[0]?.other.id).toBe('8814217');
  });

  it('falls back to the train id when iRail gives no vehicleinfo', () => {
    const body = recordedJson('liveboard-ghent-departures');
    delete body.departures.departure[0].vehicleinfo;

    expect(parseBoard(body, 'departure')[0]).toMatchObject({ trainId: 'P8972', trainName: 'P8972' });
  });
});

describe('parseTrain', () => {
  it('reads a recorded train', () => {
    const train = parseTrain(recordedJson('vehicle-ic508'));

    expect(train).toMatchObject({ id: 'IC508', name: 'IC 508', type: 'IC' });
    expect(train.stops).toHaveLength(11);

    expect(train.stops[1]).toEqual({
      station: { id: '008891009', name: 'Brugge' },
      arrival: 1798703700,
      departure: 1798703880,
      arrivalDelayMin: 0,
      departureDelayMin: 0,
      platform: null,
      cancelled: false,
    });
  });

  it('the first stop has no arrival and the last no departure', () => {
    const { stops } = parseTrain(recordedJson('vehicle-ic508'));

    expect(stops[0]).toMatchObject({ arrival: null, departure: 1798702920 });
    expect(stops.at(-1)?.departure).toBeNull();
    expect(stops.at(-1)?.arrival).toEqual(expect.any(Number));
  });

  it('reads a recorded cross-border train with its own delay per stop side', () => {
    const { stops } = parseTrain(recordedJson('vehicle-ec9246'));

    expect(stops[2]).toMatchObject({ arrivalDelayMin: 3, departureDelayMin: 8, platform: '2' });
    expect(stops.at(-1)).toMatchObject({ arrivalDelayMin: 16, departureDelayMin: 0 });
  });

  it('a recorded departure delay of -60 gives 0', () => {
    expect(parseTrain(recordedJson('vehicle-p8972')).stops[0]?.departureDelayMin).toBe(0);
  });

  it('a stop is cancelled when the train does not call there', () => {
    const { stops } = parseTrain(recordedJson('edited-vehicle-cancelled-stops'));

    expect(stops.map((stop) => stop.cancelled)).toEqual([false, false, true, false, true]);
  });

  it('a stop where only the departure is cancelled keeps its arrival', () => {
    const { stops } = parseTrain(recordedJson('edited-vehicle-cancelled-stops'));

    expect(stops[3]).toMatchObject({ arrival: 1798707180, departure: null, cancelled: false });
  });

  it('a stop where only the arrival is cancelled keeps its departure', () => {
    const body = recordedJson('vehicle-ic508');
    body.stops.stop[1].arrivalCanceled = '1';

    expect(parseTrain(body).stops[1]).toMatchObject({
      arrival: null,
      departure: 1798703880,
      cancelled: false,
    });
  });

  it('the first stop is cancelled with its departure, the last with its arrival', () => {
    const body = recordedJson('vehicle-ic508');
    body.stops.stop[0].departureCanceled = '1';
    body.stops.stop.at(-1).arrivalCanceled = '1';
    const { stops } = parseTrain(body);

    expect(stops[0]).toMatchObject({ cancelled: true, departure: 1798702920 });
    expect(stops.at(-1)).toMatchObject({ cancelled: true, arrival: expect.any(Number) });
  });

  it('only the general canceled flag also cancels a stop', () => {
    const body = recordedJson('vehicle-ic508');
    body.stops.stop[1].canceled = '1';

    expect(parseTrain(body).stops[1]?.cancelled).toBe(true);
  });

  it('a train without stops is malformed', () => {
    expect(() => parseTrain({ version: '1.4', vehicle: 'BE.NMBS.IC1', stops: null })).toThrow(UnavailableError);
  });
});

describe('parseJourneys', () => {
  it('missing vias gives one leg', () => {
    const [direct] = parseJourneys(recordedJson('connections-ghent-liege'));

    expect(direct).toMatchObject({
      departure: 1798705560, arrival: 1798711140, durationMin: 93, changes: 0,
    });

    expect(direct?.legs).toHaveLength(1);

    expect(direct?.legs[0]).toMatchObject({
      trainId: 'IC508',
      trainName: 'IC 508',
      type: 'IC',
      from: GHENT,
      to: LIEGE,
      departurePlatform: '10',
      cancelled: false,
    });
  });

  it('a journey with one via gives two legs and one change', () => {
    const journey = parseJourneys(recordedJson('connections-ghent-liege'))[1];

    expect(journey).toMatchObject({
      departure: 1798706460, arrival: 1798711860, durationMin: 90, changes: 1,
    });

    expect(journey?.legs).toEqual([
      {
        trainId: 'IC2808',
        trainName: 'IC 2808',
        type: 'IC',
        direction: 'Liège-Guillemins',
        from: GHENT,
        to: BRUSSELS_SOUTH,
        departure: 1798706460,
        arrival: 1798708080,
        departureDelayMin: 0,
        arrivalDelayMin: 0,
        departurePlatform: '10',
        arrivalPlatform: '8',
        cancelled: false,
        stops: [GHENT, BRUSSELS_SOUTH],
      },
      {
        trainId: 'ICE15',
        trainName: 'ICE 15',
        type: 'ICE',
        direction: 'Frankfurt am Main Hbf',
        from: BRUSSELS_SOUTH,
        to: LIEGE,
        departure: 1798709100,
        arrival: 1798711860,
        departureDelayMin: 0,
        arrivalDelayMin: 0,
        departurePlatform: '3',
        arrivalPlatform: '1',
        cancelled: false,
        stops: [BRUSSELS_SOUTH, BRUSSELS_NORTH, LIEGE],
      },
    ]);
  });

  it('two vias give three legs that join up', () => {
    const [journey] = parseJourneys(recordedJson('connections-two-changes'));

    expect(journey?.changes).toBe(2);
    expect(journey?.legs.map((leg) => leg.trainId)).toEqual(['IC711', 'IC19732', 'IC19721']);
    expect(journey?.legs[1]?.from).toEqual(journey?.legs[0]?.to);
    expect(journey?.legs[2]?.from).toEqual(journey?.legs[1]?.to);
  });

  it("a leg's stops include its own start and end", () => {
    const leg = parseJourneys(recordedJson('connections-ghent-liege'))[0]?.legs[0];

    expect(leg?.stops.map((stop) => stop.name)).toEqual([
      'Ghent-Sint-Pieters',
      'Brussels-South/Brussels-Midi',
      'Brussels-Central',
      'Brussels-North',
      'Leuven',
      'Liège-Guillemins',
    ]);
  });

  it('stops that already contain the start and end are not doubled', () => {
    const body = recordedJson('connections-ghent-liege');
    const { departure, arrival } = body.connection[0];
    departure.stops.stop.unshift({ stationinfo: departure.stationinfo });
    departure.stops.stop.push({ stationinfo: arrival.stationinfo });

    expect(parseJourneys(body)[0]?.legs[0]?.stops).toHaveLength(6);
  });

  it('a single via and a single stop may be objects instead of lists', () => {
    const body = recordedJson('connections-ghent-liege');
    const { vias } = body.connection[1];
    [vias.via] = vias.via;
    [vias.via.departure.stops.stop] = vias.via.departure.stops.stop;
    [, body.connection] = body.connection;

    expect(parseJourneys(body)[0]?.legs[1]?.stops).toEqual([BRUSSELS_SOUTH, BRUSSELS_NORTH, LIEGE]);
  });

  it('vias and stops as bare arrays are the lists themselves', () => {
    const body = recordedJson('connections-ghent-liege');
    const expected = parseJourneys(body);
    const connection = body.connection[1];
    connection.vias = connection.vias.via;
    connection.vias[0].departure.stops = connection.vias[0].departure.stops.stop;

    expect(parseJourneys(body)).toEqual(expected);
  });

  it('a leg is cancelled when its departure or its arrival is', () => {
    const readCancelledByLeg = (body: RawJson) => (
      parseJourneys(body)[0]?.legs.map((leg) => leg.cancelled)
    );

    expect(readCancelledByLeg(recordedJson('edited-connections-cancelled-leg'))).toEqual([true, false]);

    const body = recordedJson('edited-connections-cancelled-leg');
    body.connection[0].vias.via[0].arrival.canceled = '0';
    body.connection[0].vias.via[0].departure.canceled = '1';
    expect(readCancelledByLeg(body)).toEqual([false, true]);
  });

  it('a walking leg is a leg of type WALK without a train, and is not a change', () => {
    const [journey] = parseJourneys(recordedJson('edited-connections-walking-leg'));

    expect(journey?.changes).toBe(0);

    expect(journey?.legs[1]).toMatchObject({
      trainId: '',
      trainName: 'Walk',
      type: 'WALK',
      direction: '',
      from: BRUSSELS_SOUTH,
      to: LIEGE,
      departurePlatform: null,
    });
  });

  it('a missing direction falls back to where the leg ends', () => {
    const body = recordedJson('connections-ghent-liege');
    delete body.connection[0].departure.direction;

    expect(parseJourneys(body)[0]?.legs[0]?.direction).toBe('Liège-Guillemins');
  });

  it('no connections gives an empty list', () => {
    expect(parseJourneys({ version: '1.4', connection: [] })).toEqual([]);
    expect(parseJourneys({ version: '1.4' })).toEqual([]);
  });
});

describe('malformed answers throw UnavailableError, never a TypeError', () => {
  const parsers = {
    board: (body: unknown) => parseBoard(body, 'departure'),
    train: parseTrain,
    journeys: parseJourneys,
  };

  const brokenAnswers: unknown[] = [
    null,
    'oops',
    42,
    [],
    {},
    { exception: 'SomethingException' },
    {
      departures: { departure: [null] }, stops: { stop: [null] }, vehicle: 'BE.NMBS.IC1', connection: [null],
    },
    {
      departures: { departure: ['x'] }, stops: { stop: [{}] }, vehicle: 'BE.NMBS.IC1', connection: [{}],
    },
  ];

  describe.each(Object.entries(parsers))('%s', (_, parse) => {
    it.each(brokenAnswers.map((body) => [JSON.stringify(body), body]))('%s', (_text, body) => {
      expect(() => parse(body)).toThrow(UnavailableError);
    });
  });

  it.each(['', 'soon', null, undefined])('time %j', (time) => {
    const body = recordedJson('liveboard-ghent-departures');
    body.departures.departure[0].time = time;

    expect(() => parseBoard(body, 'departure')).toThrow(UnavailableError);
  });

  // None of these may pass for "no items": that would show an empty board or a wrong direct
  // journey.
  const notLists: unknown[] = [
    'oops',
    7,
    true,
    {},
    { number: '2' },
    {
      number: '2', departure: [], via: [], stop: [],
    },
    {
      number: '1', departure: null, via: '', stop: null,
    },
  ];

  describe.each(notLists.map((value) => [JSON.stringify(value), value]))('%s instead of a list', (_, value) => {
    it('departures', () => {
      expect(() => parseBoard({ version: '1.4', departures: value }, 'departure')).toThrow(UnavailableError);
    });

    it('vias', () => {
      const body = recordedJson('connections-ghent-liege');
      body.connection[1].vias = value;

      expect(() => parseJourneys(body)).toThrow(UnavailableError);
    });

    it('stops of a leg', () => {
      const body = recordedJson('connections-ghent-liege');
      body.connection[0].departure.stops = value;

      expect(() => parseJourneys(body)).toThrow(UnavailableError);
    });
  });

  it('one bare via instead of the list object', () => {
    const body = recordedJson('connections-ghent-liege');
    [body.connection[1].vias] = body.connection[1].vias.via;

    expect(() => parseJourneys(body)).toThrow(UnavailableError);
  });

  it('a via without its two halves', () => {
    const body = recordedJson('connections-ghent-liege');
    body.connection[1].vias.via = [{}];

    expect(() => parseJourneys(body)).toThrow(UnavailableError);
  });
});
