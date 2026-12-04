import '@lantern-kit/ui/theme.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { SurveyApp } from './App.js';

document.title = 'Lantern Survey';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <SurveyApp />
    </StrictMode>,
  );
}
