import { render } from 'svelte/server';
import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import type { BoardEntry, Fetched } from '#lib/types.ts';
import unixAt from '../../../../test/unix-at.ts';
import visibleText from '../../../../test/visible-text.ts';

const getBoard = vi.hoisted(() => vi.fn());

vi.mock('#lib/server/irail/index.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getBoard,
}));

const { NotFoundError, UnavailableError } = await import('#lib/server/irail/index.ts');
const { load } = await import('./+page.server.ts');
const { default: Page } = await import('./+page.svelte');

const entry: BoardEntry = {
  trainId: 'IC537',
  trainName: 'IC 537',
  other: { id: '008891702', name: 'Oostende' },
  time: Date.UTC(2026, 11, 30, 23, 30) / 1000, // 00:30 the next day in Belgium
  delayMin: 0,
  platform: '12',
  cancelled: false,
};

const fetched = (data: BoardEntry[], isStale = false): Fetched<BoardEntry[]> => ({
  data,
  fetchedAt: Date.UTC(2026, 11, 30, 15, 37) / 1000,
  stale: isStale,
});

async function openPage(path: string) {
  const url = new URL(path, 'http://localhost');
  const locals: App.Locals = {};

  const event = {
    params: { id: url.pathname.split('/').at(-1)! }, url, locals, depends() {}, setHeaders() {},
  };

  const data = await load(event as unknown as Parameters<typeof load>[0]);
  const { body } = render(Page, { props: { data, params: event.params } as never });
  return { body, text: visibleText(body), locals };
}

beforeEach(() => {
  getBoard.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.useRealTimers());

describe('station page', () => {
  test('asks for departures, or for arrivals on that tab', async () => {
    getBoard.mockResolvedValue(fetched([entry]));
    await openPage('/station/008892007');
    await openPage('/station/008892007?show=arrivals');
    await openPage('/station/008892007?show=nonsense');

    expect(getBoard.mock.calls).toEqual([
      ['008892007', 'departure'],
      ['008892007', 'arrival'],
      ['008892007', 'departure'],
    ]);
  });

  // The train may have started the day before, so the train page has to know the moment.
  test.each(['departures', 'arrivals'])('%s after midnight link with the Belgian date and the moment', async (show) => {
    getBoard.mockResolvedValue(fetched([entry]));
    const { body, text } = await openPage(`/station/008892007?show=${show}`);

    expect(text).toContain('00:30');
    expect(body).toContain(`href="/train/IC537?date=2026-12-31&amp;at=${entry.time}"`);
  });

  test('does not link a train without id', async () => {
    getBoard.mockResolvedValue(fetched([{ ...entry, trainId: '', trainName: 'Bus' }]));
    const { body, text } = await openPage('/station/008892007');

    expect(text).toContain('Bus');
    expect(body).not.toContain('/train/');
  });

  test('two identical entries do not break the page', async () => {
    getBoard.mockResolvedValue(fetched([entry, entry]));

    expect((await openPage('/station/008892007')).body.match(/IC537/g)).toHaveLength(2);
  });

  test('old data says how old it is', async () => {
    getBoard.mockResolvedValue(fetched([entry], true));
    const { text, locals } = await openPage('/station/008892007');

    expect(text).toContain('Oostende');
    expect(text).toContain('This is the information from 16:37');
    expect(locals.status).toBeUndefined();
  });

  test('old data names its day when that is not today in Belgium', async () => {
    getBoard.mockResolvedValue({ ...fetched([entry], true), fetchedAt: unixAt(30, 23, 55) });

    vi.useFakeTimers({ now: unixAt(30, 23, 59) * 1000 });
    expect((await openPage('/station/008892007')).text).toContain('This is the information from 23:55.');

    vi.setSystemTime(unixAt(31, 0, 5) * 1000);

    expect((await openPage('/station/008892007')).text).toContain(
      'This is the information from 23:55 on Wednesday 30 December 2026.',
    );
  });

  test('fresh data has no such notice', async () => {
    getBoard.mockResolvedValue(fetched([entry]));

    expect((await openPage('/station/008892007')).text).not.toContain('This is the information from');
  });

  test('an unknown station is a 404, without asking iRail', async () => {
    await expect(openPage('/station/000000000')).rejects.toMatchObject({ status: 404 });
    expect(getBoard).not.toHaveBeenCalled();
  });

  test('a station that iRail does not know', async () => {
    getBoard.mockRejectedValue(new NotFoundError('no'));
    const { text, locals } = await openPage('/station/8814217');

    expect(text).toContain('There is no train information for this station.');
    expect(locals.status).toBeUndefined();
  });

  test('iRail down', async () => {
    getBoard.mockRejectedValue(new UnavailableError('secret detail'));
    const { text, locals } = await openPage('/station/008892007');

    expect(text).toContain('Ghent-Sint-Pieters');
    expect(text).toContain('Train information is unavailable right now');
    expect(text).not.toContain('secret detail');
    expect(locals.status).toBe(503);
  });

  test('a bug is not mistaken for an outage', async () => {
    getBoard.mockRejectedValue(new TypeError('bug'));

    await expect(openPage('/station/008892007')).rejects.toThrow('bug');
  });
});
