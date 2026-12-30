/** Unix seconds of a Belgian winter time in December 2026. Day 32 is 1 January. */
export default function unixAt(day: number, hour: number, minute: number): number {
  return Date.UTC(2026, 11, day, hour - 1, minute) / 1000;
}
