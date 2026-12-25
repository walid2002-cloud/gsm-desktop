import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth/AuthContext';
import { DataRefreshProvider } from './context/DataRefreshContext';
import { LanguageProvider } from './i18n/LanguageContext';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import './styles/global.css';
import './styles/modern.css';
import { isSupabaseMode } from './lib/supabase';
import { installTilt3d } from './utils/tilt3d';

installTilt3d();

// Préchargement du module Supabase en parallèle du premier affichage.
if (isSupabaseMode) import('./api/supabaseApi');

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <LanguageProvider>
        <AuthProvider>
          <DataRefreshProvider>
            <App />
          </DataRefreshProvider>
        </AuthProvider>
      </LanguageProvider>
    </BrowserRouter>
  </React.StrictMode>
);
