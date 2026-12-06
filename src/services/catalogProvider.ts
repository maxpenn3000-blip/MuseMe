/**
 * Catalog providers. Phase 1 ships only the SIMULATED provider. Real
 * providers (Apple Music, Spotify, YouTube…) would implement the same
 * interface, each declaring what its licence actually allows.
 */
import { buildSimulatedCatalog } from '../data/buildCatalog';
import type { Catalog, ProviderName } from '../data/types';
import { catalogFromDiscover, loadDiscoverFile } from './discoverCatalog';

export interface CatalogProvider {
  readonly name: ProviderName;
  readonly displayName: string;
  readonly simulated: boolean;
  /** Can this provider play full tracks, previews, or nothing? */
  readonly capabilities: { search: boolean; playback: 'full' | 'preview' | 'none'; audioAnalysis: boolean };
  load(): Promise<Catalog>;
}

export const simulatedProvider: CatalogProvider = {
  name: 'simulated',
  displayName: 'Simulated catalog',
  simulated: true,
  capabilities: { search: true, playback: 'preview', audioAnalysis: false },
  async load() {
    // a short, honest delay so the loading state is exercised
    await new Promise((r) => setTimeout(r, 350));
    if (new URLSearchParams(location.search).has('failCatalog')) throw new Error('Simulated catalog failed to load (test flag).');
    const extra = Number(new URLSearchParams(location.search).get('stress') ?? 0);
    return buildSimulatedCatalog(110 + Math.max(0, Math.min(4000, extra)));
  },
};

/**
 * Real songs: popular recordings (ListenBrainz) with measured features
 * (AcousticBrainz). Played through YouTube once a match is found.
 */
export const realDiscoverProvider: CatalogProvider = {
  name: 'youtube',
  displayName: 'Real songs (ListenBrainz + AcousticBrainz)',
  simulated: false,
  capabilities: { search: true, playback: 'full', audioAnalysis: true },
  async load() {
    return catalogFromDiscover(await loadDiscoverFile());
  },
};

/** Demo songs only when asked for (automated tests, or ?demo in the address). */
export function demoMode(): boolean {
  try {
    const q = new URLSearchParams(location.search);
    return q.has('demo') || q.has('stress') || q.has('failCatalog') || localStorage.getItem('sonic-landscape:demo') === '1';
  } catch {
    return false;
  }
}
