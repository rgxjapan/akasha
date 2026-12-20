import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initAkashaBridge } from './lib/akashaBridge';
import './index.css';
import App from './App';
import { AppProvider } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WindowControls } from './components/WindowControls';

initAkashaBridge();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <AppProvider>
        <App />
        <WindowControls />
      </AppProvider>
    </ErrorBoundary>
  </StrictMode>
);
