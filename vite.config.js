import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  server: {
    host: true, // reachable from other devices
    allowedHosts: true, // allow the HTTPS tunnel's hostname
    proxy: {
      // Real-time game traffic goes to the game server (used from stage 2).
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
  build: {
    rollupOptions: {
      input: { booth: page('index.html'), play: page('play.html') },
    },
  },
});
