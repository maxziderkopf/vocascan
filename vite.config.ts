import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative statt absoluter Pfade: die App funktioniert dadurch unverändert
  // sowohl im Domain-Root (Netlify) als auch in einem Unterordner wie
  // https://username.github.io/vocascan/ (GitHub Pages) – ohne Konfiguration
  // pro Hosting-Ziel.
  base: './',
  server: {
    // Damit die App vom Handy im gleichen WLAN erreichbar ist.
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          // OCR-Engine getrennt bündeln: wird erst beim ersten Scan geladen.
          tesseract: ['tesseract.js'],
        },
      },
    },
  },
});
