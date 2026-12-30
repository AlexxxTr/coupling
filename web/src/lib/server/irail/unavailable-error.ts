/** iRail is down, slow, too busy or gives nonsense, and there is no old data to show. */
export default class UnavailableError extends Error {
  override name = 'UnavailableError';
}
