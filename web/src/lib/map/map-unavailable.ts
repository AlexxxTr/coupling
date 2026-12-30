/** The map could not be loaded, or its engine crashed twice. */
export default class MapUnavailable extends Error {
  constructor(cause: unknown) {
    super('The map is not available', { cause });
    this.name = 'MapUnavailable';
  }
}
