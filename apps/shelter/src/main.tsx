import '@lantern-kit/ui/theme.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ShelterApp } from './App.js';

document.title = 'Lantern Shelter';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ShelterApp />
    </StrictMode>,
  );
}
