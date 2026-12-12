import { createRoot } from 'react-dom/client';
import './app.css';
import { App } from './App';
import { startMonitoring, startOffline } from './lib/monitor';

createRoot(document.getElementById('root')!).render(<App />);

const later = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 2000));
later(() => {
  startMonitoring();
  startOffline();
});
