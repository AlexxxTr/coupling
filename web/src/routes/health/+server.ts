import { text } from '@sveltejs/kit';

/** For the container's health check: the site answers. It says nothing about iRail. */
export const GET = () => text('ok', { headers: { 'cache-control': 'no-store' } });
