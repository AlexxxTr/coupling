import type { Handle } from '@sveltejs/kit/hooks';

/** Files from `static` and the built scripts don't come through here: adapter-node sends those. */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

/**
 * Adds the security headers. Also lets a page render as usual and still have another status, by
 * setting `locals.status` in `load`.
 */
export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  const { status } = event.locals;

  Object.entries(SECURITY_HEADERS).forEach(([name, value]) => response.headers.set(name, value));

  // For a data request, anything but 200 makes SvelteKit replace the page by the error page.
  if (!status || event.isDataRequest || response.status !== 200) return response;

  return new Response(response.body, { status, headers: response.headers });
};
