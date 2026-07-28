// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Server output is required: the whole spike lives in an API route, and a
// static build would never execute it.
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
});
