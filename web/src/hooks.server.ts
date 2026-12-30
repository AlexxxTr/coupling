import type { Handle } from '@sveltejs/kit/hooks';

/**
 * Lets a page render as usual and still have another status, by setting `locals.status` in `load`.
 */
export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  // For a data request, anything but 200 makes SvelteKit replace the page by the error page.
  if (!event.locals.status || event.isDataRequest || response.status !== 200) return response;
  return new Response(response.body, { status: event.locals.status, headers: response.headers });
};
