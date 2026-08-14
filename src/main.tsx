import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root-Element fehlt.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Entwicklungshilfe: Pipeline-Selbsttest in der Konsole verfügbar machen.
if (import.meta.env.DEV) {
  void import('./dev/selftest').then((m) => m.installSelfTest());
}

// Service Worker nur in der gebauten App registrieren – im Dev-Server stört er.
// Relativer Pfad (kein führendes "/"): funktioniert dadurch unverändert im
// Domain-Root und in einem Unterordner (GitHub Pages).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('sw.js').catch(() => {
      // Ohne Service Worker läuft die App weiterhin, nur eben nicht offline.
    });
  });
}
