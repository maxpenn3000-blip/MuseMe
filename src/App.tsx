import { useEffect, useRef, useState } from 'react';
import { Landscape } from './render/Landscape';
import { boot, openSearch, setPanel, startClock, inspect, useStore, getState, subscribe, setPlaylistsOpen, closeAddToPlaylist, setNowPlaying, setImmersive, setZen, skipBy, openConnectionMap } from './state/store';
import { YouTubeHost } from './ui/YouTubeHost';
import { ListenerChip } from './ui/ListenerChip';
import { initListener } from './services/listenerClient';
import { initListenerLearning } from './services/listenerLearning';
import { NowPlaying } from './ui/NowPlaying';
import { Immersive } from './ui/Immersive';
import { AddToPlaylistDialog } from './ui/Playlists';
import { LibrarySheet } from './ui/Library';
import { ConnectionMap } from './ui/ConnectionMap';
import type { CameraState } from './render/types';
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
  const sheetOpen = useStore((s) => s.search.open || s.settingsOpen || !!s.inspectId || s.playlistsOpen);
  const npOpen = useStore((s) => s.nowPlayingOpen);
  const immersive = useStore((s) => s.immersive);

  useEffect(() => {
    const ls = new Landscape(hostRef.current!);
    landscapeRef.current = ls;
    setRendererKind(ls.rendererKind);
    boot();
    startClock();
    initListener();
    initListenerLearning();
    // Now Playing: remember the exact landscape view and restore it on return.
    let saved: CameraState | null = null;
    let wasOpen = false;
    const unsub = subscribe(() => {
      // "away" = Now Playing or the immersive view (which opens from it)
      const open = getState().nowPlayingOpen || getState().immersive;
      if (open === wasOpen) return;
      wasOpen = open;
      if (open) saved = ls.snapshotCamera();
      else if (saved) {
        ls.restoreCamera(saved);
        saved = null;
        window.setTimeout(() => document.querySelector<HTMLElement>('.mp-track')?.focus(), 30);
      }
    });
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea');
      const onButton = (e.target as HTMLElement).closest('input[type=range]');
      if (!typing && !onButton && !e.metaKey && !e.ctrlKey && !e.altKey && getState().player.trackId) {
        const k = e.key.toLowerCase();
        if (k === 'j' || k === 'l' || ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && (getState().nowPlayingOpen || getState().immersive))) {
          e.preventDefault();
          skipBy(k === 'j' || e.key === 'ArrowLeft' ? -10 : 10);
          return;
        }
      }
      if (e.key === '/' && !typing) {
        e.preventDefault();
        openSearch(true);
      } else if (e.key === 'Escape') {
        const s = getState();
        if (s.mapStart) openConnectionMap(null);
        else if (s.addToPlaylistIds) closeAddToPlaylist();
        else if (s.inspectId) inspect(null);
        else if (s.zen) setZen(false);
        else if (s.immersive) setImmersive(false);
        else if (s.nowPlayingOpen) setNowPlaying(false);
        else if (s.search.open) openSearch(false);
        else if (s.playlistsOpen) setPlaylistsOpen(false);
        else if (s.moodOpen || s.settingsOpen) setPanel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unsub();
      ls.dispose();
    };
  }, []);

  return (
    <div className={`app world-${world}` + (sheetOpen ? ' sheet-open' : '') + (npOpen ? ' np-open' : '') + (immersive ? ' immersive' : '')}>
      <div
        ref={hostRef}
        {...(npOpen || immersive ? { inert: '' } : {})}
        className="landscape"
        tabIndex={0}
        role="application"
        aria-label={`${world === 'library' ? 'My Library' : 'Discover'} sonic landscape. Arrow keys pan, plus and minus zoom, 0 shows everything, Enter inspects the selected song. Use search for a list view.`}
      />
      <TopBar />
      <ListenerChip />
      <LensChips />
      <Hint />
      <EmptyLibrary />
      <ZoomControls onZoom={(f) => landscapeRef.current?.zoomBy(f)} />
      <MoodPanel />
      <SearchSheet />
      <InspectSheet />
      <SettingsPanel rendererKind={rendererKind} />
      <LibrarySheet />
      <ConnectionMap />
      <MiniPlayer />
      <NowPlaying />
      <Immersive />
      <AddToPlaylistDialog />
      <YouTubeHost />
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
