/**
 * Catalog providers. Phase 1 ships only the SIMULATED provider. Real
 * providers (Apple Music, Spotify, YouTube…) would implement the same
 * interface, each declaring what its licence actually allows.
 */
import { buildSimulatedCatalog } from '../data/buildCatalog';
import type { Catalog, ProviderName } from '../data/types';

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
