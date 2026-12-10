import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CockpitPage } from './pages/CockpitPage';
import { IncidentPage } from './pages/IncidentPage';
import { JoinIncidentPage } from './pages/JoinIncidentPage';
import { ReviewIncidentPage } from './pages/ReviewIncidentPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CockpitPage />} />
        <Route path="/incident/:id" element={<IncidentPage />} />
        <Route path="/join/:id" element={<JoinIncidentPage />} />
        <Route path="/review/:id" element={<ReviewIncidentPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
