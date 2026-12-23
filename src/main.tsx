import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Direct visits to /<base>/map arrive through 404.html; send them to the hash route.
const { BASE_URL } = import.meta.env;
if (location.pathname.startsWith(BASE_URL) && location.pathname.length > BASE_URL.length && !location.pathname.endsWith('/index.html')) {
  history.replaceState(null, '', `${BASE_URL}#/${location.pathname.slice(BASE_URL.length)}`);
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
