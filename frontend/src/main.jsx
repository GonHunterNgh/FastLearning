import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { ConfirmProvider } from './components/ConfirmProvider.jsx';
import './index.css';
import './services/installPrompt';
import { registerServiceWorker } from './services/pushNotification';
import { audioPrefetchManager } from './services/audioPrefetchManager';

registerServiceWorker();

if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.__audioPrefetchManager = audioPrefetchManager;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ErrorBoundary>
  </React.StrictMode>
);


