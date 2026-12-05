import { useEffect, useRef, useState } from 'react';
import { Landscape } from './render/Landscape';
import { boot, openSearch, setPanel, startClock, inspect, useStore, getState } from './state/store';
import { InspectSheet } from './ui/InspectSheet';
import { EmptyLibrary, Hint, LensChips, MiniPlayer, MoodPanel, SettingsPanel, Toast, TopBar, ZoomControls } from './ui/Panels';
import { SearchSheet } from './ui/SearchSheet';

export function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const landscapeRef = useRef<Landscape | null>(null);
  const [rendererKind, setRendererKind] = useState('…');
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);
  const world = useStore((s) => s.world);
  const sheetOpen = useStore((s) => s.search.open || s.settingsOpen || !!s.inspectId);

  useEffect(() => {
    const ls = new Landscape(hostRef.current!);
    landscapeRef.current = ls;
    setRendererKind(ls.rendererKind);
    boot();
    startClock();
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea');
      if (e.key === '/' && !typing) {
        e.preventDefault();
        openSearch(true);
      } else if (e.key === 'Escape') {
        const s = getState();
        if (s.inspectId) inspect(null);
        else if (s.search.open) openSearch(false);
        else if (s.moodOpen || s.settingsOpen) setPanel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      ls.dispose();
    };
  }, []);

  return (
    <div className={`app world-${world}` + (sheetOpen ? ' sheet-open' : '')}>
      <div
        ref={hostRef}
        className="landscape"
        tabIndex={0}
        role="application"
        aria-label={`${world === 'library' ? 'My Library' : 'Discover'} sonic landscape. Arrow keys pan, plus and minus zoom, 0 shows everything, Enter inspects the selected song. Use search for a list view.`}
      />
      <TopBar />
      <LensChips />
      <Hint />
      <EmptyLibrary />
      <ZoomControls onZoom={(f) => landscapeRef.current?.zoomBy(f)} />
      <MoodPanel />
      <SearchSheet />
      <InspectSheet />
      <SettingsPanel rendererKind={rendererKind} />
      <MiniPlayer />
      <Toast />
      {status === 'loading' && (
        <div className="boot-screen" role="status">
          <div className="boot-orb" />
          <p>Tuning the landscape…</p>
        </div>
      )}
      {status === 'error' && (
        <div className="boot-screen" role="alert">
          <p>Couldn’t load the music catalog.</p>
          <p className="muted small">{error}</p>
          <button className="pill-btn primary" onClick={() => boot()}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
