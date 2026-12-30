import type { Journey } from './types.ts';

/** Where to buy a ticket. For now the start page: we don't know how to fill in a journey there. */
export default function bookingUrl(_journey: Journey): string {
  return 'https://www.belgiantrain.be/en';
}
