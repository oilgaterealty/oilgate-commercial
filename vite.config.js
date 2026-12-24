import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Relative URLs keep both GitHub Pages and custom domains working.
export default defineConfig(({ mode }) => {
  const { VITE_SITE_KIND } = loadEnv(mode, process.cwd(), 'VITE_SITE_KIND');
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'oilgate-deals-owner-install',
        transformIndexHtml() {
          if (VITE_SITE_KIND === 'owner') {
            return [
              { tag: 'link', attrs: { rel: 'manifest', href: './deals.webmanifest' } },
              { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: './icons/oilgate-deals-favicon-32.png?v=7', sizes: '32x32' } },
            ];
          }
          return [
            { tag: 'link', attrs: { rel: 'manifest', href: './charlotte.webmanifest' } },
          ];
        },
      },
    ],
    worker: { format: 'es' },
  };
});
