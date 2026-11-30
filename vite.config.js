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
        name: 'oilgate-proforma-frame-policy',
        transformIndexHtml(html) {
          // Only team-capable builds embed the owner-requested view-only sheet.
          if (VITE_SITE_KIND === 'seller') return html;
          return html.replace("frame-src 'self'", "frame-src https://docs.google.com 'self'");
        },
      },
      {
        name: 'oilgate-deals-owner-install',
        transformIndexHtml() {
          if (VITE_SITE_KIND !== 'owner') return;
          return [
            { tag: 'link', attrs: { rel: 'manifest', href: './deals.webmanifest' } },
            { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: './icons/oilgate-deals-192.png' } },
          ];
        },
      },
    ],
    worker: { format: 'es' },
  };
});
