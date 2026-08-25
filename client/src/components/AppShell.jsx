import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Activity, LayoutDashboard, Mic, Network } from 'lucide-react';
import { api } from '../services/api.js';
import { StatusPill } from './ui/StatusPill.jsx';
import { clsx } from './ui/clsx.js';

/**
 * AppShell — persistent chrome: brand, primary nav, and a live badge reporting
 * which engines are actually running.
 *
 * That badge is not decoration. This app deliberately works with no API key and
 * no database, and it would be dishonest to let someone believe an LLM is
 * conducting the interview when the deterministic engine is. The header states
 * the truth on every screen.
 */

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/interview', label: 'Interview', icon: Mic },
  { to: '/system-design', label: 'System design', icon: Network },
];

export function AppShell({ children }) {
  const [health, setHealth] = useState(null);
  const [offline, setOffline] = useState(false);
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    api
      .health()
      .then((data) => {
        if (!cancelled) {
          setHealth(data);
          setOffline(false);
        }
      })
      .catch(() => {
        if (!cancelled) setOffline(true);
      });
    return () => {
      cancelled = true;
    };
    // Re-check on navigation: the server may have been started after the tab.
  }, [location.pathname]);

  const engine = health?.feedback?.active;
  const usingMock = engine === 'mock';

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-40 border-b border-console-600 bg-console-900/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[1600px] items-center gap-6 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <Activity size={18} className="text-signal" aria-hidden="true" />
            <span className="font-display text-base font-bold uppercase tracking-[0.14em] text-chalk">
              Loopback
            </span>
          </Link>

          <nav className="flex items-center gap-1" aria-label="Primary">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-2 rounded-panel px-3 py-1.5 font-display text-sm font-semibold uppercase tracking-[0.06em] transition-colors',
                    isActive
                      ? 'bg-signal/10 text-signal'
                      : 'text-chalk-faint hover:bg-console-700 hover:text-chalk-dim',
                  )
                }
              >
                <Icon size={15} aria-hidden="true" />
                <span className="hidden sm:inline">{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {offline ? (
              <StatusPill tone="defect">server offline</StatusPill>
            ) : health ? (
              <>
                <StatusPill tone={usingMock ? 'caution' : 'signal'} live={!usingMock}>
                  {usingMock ? 'deterministic engine' : engine}
                </StatusPill>
                <StatusPill tone="mute" className="hidden md:inline-flex">
                  {health.storage}
                </StatusPill>
              </>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6">{children}</main>

      <footer className="border-t border-console-600 px-4 py-3 sm:px-6">
        <p className="mx-auto max-w-[1600px] font-mono text-[0.6875rem] text-chalk-faint">
          Speech recognition and audio analysis run entirely in this browser — no audio is
          uploaded.
        </p>
      </footer>
    </div>
  );
}

export default AppShell;
