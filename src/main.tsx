import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initTankoBridge } from './lib/tankoBridge';
import './index.css';
import App from './App';
import { AppProvider } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';

initTankoBridge();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <AppProvider>
        <App />
      </AppProvider>
    </ErrorBoundary>
  </StrictMode>
);
