/**
 * Musical lineage (original → remix / cover / sample / alternate).
 * Kept separate from sonic similarity: a remix can live far away from its
 * original in the landscape while still being visibly connected to it.
 */
import type { Relationship, RelationshipType, TrackId } from '../data/types';

export const RELATION_LABEL: Record<RelationshipType, string> = {
  remix_of: 'Remix',
  cover_of: 'Cover',
  samples: 'Samples',
  alternate_of: 'Alternate version',
  live_of: 'Live',
  acoustic_of: 'Acoustic',
};

export interface FamilyMember {
  id: TrackId;
  /** How this member relates to the root. `null` for the root itself. */
  relation: RelationshipType | null;
}

export class RelationshipGraph {
  private parentOf = new Map<TrackId, Relationship>();
  private childrenOf = new Map<TrackId, Relationship[]>();

  constructor(readonly relationships: Relationship[]) {
    for (const r of relationships) {
      this.parentOf.set(r.from, r);
      const arr = this.childrenOf.get(r.to) ?? [];
      arr.push(r);
      this.childrenOf.set(r.to, arr);
    }
  }

  parent(id: TrackId): Relationship | undefined {
    return this.parentOf.get(id);
  }

  children(id: TrackId): Relationship[] {
    return this.childrenOf.get(id) ?? [];
  }

  root(id: TrackId): TrackId {
    let cur = id;
    const seen = new Set<TrackId>();
    while (this.parentOf.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = this.parentOf.get(cur)!.to;
    }
    return cur;
  }

  /** The whole lineage family of a track, root first. */
  family(id: TrackId): FamilyMember[] {
    const root = this.root(id);
    const out: FamilyMember[] = [{ id: root, relation: null }];
    const queue = [root];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const r of this.children(cur)) {
        out.push({ id: r.from, relation: r.type });
        queue.push(r.from);
      }
    }
    return out;
  }

  hasFamily(id: TrackId): boolean {
    return this.parentOf.has(id) || this.childrenOf.has(id);
  }

  /** Edges (from, to) within a family, for drawing lineage lines. */
  edgesFor(id: TrackId): Relationship[] {
    const fam = new Set(this.family(id).map((m) => m.id));
    return this.relationships.filter((r) => fam.has(r.from));
  }
}
