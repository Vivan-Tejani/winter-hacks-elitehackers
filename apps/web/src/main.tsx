import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { restoreMotionChoice } from './lib/motion.js';
import '@fontsource/baloo-2/700.css';
import '@fontsource/mukta/400.css';
import '@fontsource/mukta/600.css';
import '@fontsource/mukta/700.css';
import './styles/tokens.css';
import './styles/global.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

restoreMotionChoice();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
