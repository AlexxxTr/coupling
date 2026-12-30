// What iRail answers, for tests.
// Recorded: the bodies in test/fixtures and their status codes. Some lists in them were shortened.
// Plausible, but never recorded: the fixtures that start with "edited-", which were changed or made
// by hand; the empty board of any station but Agde; all headers; and the HTML of the error pages.
import { readFileSync } from 'node:fs';
import { mockAgent } from './network.ts';

type AnswerHeaders = Record<string, string>;

export const IRAIL_ORIGIN = 'https://api.irail.be';
export const JSON_HEADERS: AnswerHeaders = { 'content-type': 'application/json;charset=UTF-8' };
const HTML_HEADERS: AnswerHeaders = { 'content-type': 'text/html' };

/** The body of a recorded answer, as text. */
export const recorded = (fixtureName: string): string => (
  readFileSync(new URL(`./fixtures/${fixtureName}.json`, import.meta.url), 'utf8')
);

const EMPTY_LIVEBOARD = recorded('liveboard-empty');
const EMPTY_LIVEBOARD_STATION_ID = '008778127';

/** The recorded board of a station without trains, for any station. */
export const emptyLiveboard = (stationId: string): string => (
  EMPTY_LIVEBOARD.replaceAll(EMPTY_LIVEBOARD_STATION_ID, stationId)
);

/** Bodies of errors that iRail itself reports. */
const RECORDED_ERRORS: Record<number, string> = {
  400: recorded('error-400-unknown-station'),
  404: recorded('error-404-unknown-vehicle'),
};

/**
 * An error by status. All but 400 and 404 come from the web server before iRail, as a page of HTML.
 */
export function errorAnswer(statusCode: number) {
  const recordedError = RECORDED_ERRORS[statusCode];

  if (recordedError) {
    return { statusCode, data: recordedError, responseOptions: { headers: JSON_HEADERS } };
  }

  const page = `<html>\r\n<head><title>${statusCode}</title></head>\r\n<body><h1>${statusCode}</h1></body>\r\n</html>\r\n`;

  return { statusCode, data: page, responseOptions: { headers: HTML_HEADERS } };
}

/** Any request to this endpoint of iRail, still to be given an answer. */
export const askedFor = (
  endpoint: 'liveboard' | 'vehicle' | 'connections',
  origin = IRAIL_ORIGIN,
) => mockAgent()
  .get(origin)
  .intercept({ path: (path) => path.startsWith(`/v1/${endpoint}/?`) });
