import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations
          .filter((reg) => {
            const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
            return scriptUrl.includes('dev-sw.js');
          })
          .map((reg) => reg.unregister())
      );
      const reg = await navigator.serviceWorker.register('/sw.js');
      reg.update().catch(() => undefined);
    } catch {
      // Ignore service worker registration errors in unsupported contexts
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
