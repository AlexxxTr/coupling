/** For the container's health check: the site answers. It says nothing about iRail. */
export const GET = () => new Response('ok', { headers: { 'cache-control': 'no-store' } });
