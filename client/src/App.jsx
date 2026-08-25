import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { InterviewRoom } from './pages/InterviewRoom.jsx';
import { SystemDesignRoom } from './pages/SystemDesignRoom.jsx';
import { ReportPage } from './pages/ReportPage.jsx';

/**
 * Routes are flat and shallow on purpose: each room is a self-contained
 * workspace, and a session id in the URL means a report can be shared or
 * revisited after a reload.
 */
export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/interview" element={<InterviewRoom />} />
        <Route path="/interview/:sessionId" element={<InterviewRoom />} />
        <Route path="/system-design" element={<SystemDesignRoom />} />
        <Route path="/system-design/:sessionId" element={<SystemDesignRoom />} />
        <Route path="/report/:sessionId" element={<ReportPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
