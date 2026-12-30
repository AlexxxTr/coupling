/** iRail says that what we asked for does not exist. */
export default class NotFoundError extends Error {
  override name = 'NotFoundError';
}
