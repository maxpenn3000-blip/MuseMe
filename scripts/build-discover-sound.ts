/**
 * Adds the SOUND MAP to the Discover catalog (public/discover/catalog.json):
 * where each song sits, so that neighbours sound alike (engine/soundMap.ts).
 *
 *   1. AcousticBrainz low- and high-level documents for every Discover song
 *      (cached in node_modules/.cache/sound-raw.json, so re-runs are quick)
 *   2. standardise + weight the features, PCA to 16 dimensions
 *   3. t-SNE to 2D (songs that sound alike end up together)
 *   4. rotate the map so "up" still leans energetic and "right" brighter /
 *      happier (as before), and scale it to the landscape
 *
 * Run after build:discover:  npm run build:discover-sound
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { catalogFromDiscover, type DiscoverFile } from '../src/services/discoverCatalog';
import { projectAnalysis } from '../src/engine/spatial';
import { SOUND_DIMS, soundFeatures, soundWeights, type SoundRegion, type SoundSpec } from '../src/engine/soundMap';

const FILE = 'public/discover/catalog.json';
const CACHE = 'node_modules/.cache/sound-raw.json';
const COMPONENTS = 16;
const UA = 'SonicLandscape-catalog-builder/0.1 (personal, non-commercial)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, tries = 5): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA } });
      if (res.status === 429 || res.status >= 500) throw new Error('HTTP ' + res.status);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(2000 * 2 ** i);
    }
  }
}

/* ───────── deterministic random (for t-SNE tie-breaking only) ───────── */
let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

/* ───────── PCA (Jacobi eigen-decomposition of the covariance) ───────── */
function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const n = A.length;
  const a = A.map((r) => [...r]);
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-12) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  const order = a.map((r, i) => ({ i, val: r[i] })).sort((x, y) => y.val - x.val);
  return { values: order.map((o) => o.val), vectors: order.map((o) => v.map((row) => row[o.i])) };
}

/* ───────── t-SNE (exact; fine for a few thousand points) ───────── */
function tsne(X: number[][], perplexity = 30, iters = 1000): number[][] {
  const n = X.length;
  const D = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      let s = 0;
      for (let k = 0; k < X[i].length; k++) s += (X[i][k] - X[j][k]) ** 2;
      D[i * n + j] = D[j * n + i] = s;
    }
  // conditional P with a per-point bandwidth matching the perplexity
  const P = new Float64Array(n * n);
  const target = Math.log(perplexity);
  for (let i = 0; i < n; i++) {
    let lo = -Infinity;
    let hi = Infinity;
    let beta = 1;
    for (let tries = 0; tries < 60; tries++) {
      let sum = 0;
      let sumDP = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const p = Math.exp(-D[i * n + j] * beta);
        P[i * n + j] = p;
        sum += p;
        sumDP += D[i * n + j] * p;
      }
      const H = Math.log(sum || 1e-300) + (beta * sumDP) / (sum || 1e-300);
      if (Math.abs(H - target) < 1e-5) break;
      if (H > target) {
        lo = beta;
        beta = hi === Infinity ? beta * 2 : (beta + hi) / 2;
      } else {
        hi = beta;
        beta = lo === -Infinity ? beta / 2 : (beta + lo) / 2;
      }
    }
    let sum = 0;
    for (let j = 0; j < n; j++) sum += P[i * n + j];
    for (let j = 0; j < n; j++) P[i * n + j] /= sum || 1;
  }
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const p = Math.max((P[i * n + j] + P[j * n + i]) / (2 * n), 1e-12);
      P[i * n + j] = P[j * n + i] = p;
    }
  // start from the first two principal components (stable, keeps global shape)
  let Y = X.map((x) => [x[0] * 1e-2 + (rand() - 0.5) * 1e-4, x[1] * 1e-2 + (rand() - 0.5) * 1e-4]);
  const gains = Y.map(() => [1, 1]);
  const upd = Y.map(() => [0, 0]);
  const num = new Float64Array(n * n);
  const lr = Math.max(200, n / 12);
  for (let it = 0; it < iters; it++) {
    const exag = it < 250 ? 12 : 1;
    const mom = it < 250 ? 0.5 : 0.8;
    let Z = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = Y[i][0] - Y[j][0];
        const dy = Y[i][1] - Y[j][1];
        const q = 1 / (1 + dx * dx + dy * dy);
        num[i * n + j] = num[j * n + i] = q;
        Z += 2 * q;
      }
    for (let i = 0; i < n; i++) {
      let gx = 0;
      let gy = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const q = num[i * n + j];
        const m = (exag * P[i * n + j] - q / Z) * q;
        gx += m * (Y[i][0] - Y[j][0]);
        gy += m * (Y[i][1] - Y[j][1]);
      }
      const g = [4 * gx, 4 * gy];
      for (let d = 0; d < 2; d++) {
        gains[i][d] = Math.sign(g[d]) !== Math.sign(upd[i][d]) ? gains[i][d] + 0.2 : Math.max(0.01, gains[i][d] * 0.8);
        upd[i][d] = mom * upd[i][d] - lr * gains[i][d] * g[d];
      }
    }
    for (let i = 0; i < n; i++) {
      Y[i][0] += upd[i][0];
      Y[i][1] += upd[i][1];
    }
    const mx = Y.reduce((a, y) => a + y[0], 0) / n;
    const my = Y.reduce((a, y) => a + y[1], 0) / n;
    Y = Y.map((y) => [y[0] - mx, y[1] - my]);
    if (it % 100 === 99) console.log(`t-SNE ${it + 1}/${iters}`);
  }
  return Y;
}

/* ───────── regions: clusters on the map, named by how they sound ───────── */

/**
 * Region names: the best-known artists of the cluster (AcousticBrainz's genre
 * guesses are too noisy to name anything), described in plain sound words
 * from the measured features (tempo, energy, acoustic vs electric …).
 */
const WORDS: { f: number; hi: string; lo: string | null }[] = [
  { f: 2, hi: 'fast', lo: 'slow' },
  { f: 3, hi: 'energetic', lo: 'calm' },
  { f: 4, hi: 'sunny', lo: 'moody' },
  { f: 5, hi: 'danceable', lo: null },
  { f: 6, hi: 'acoustic', lo: 'electric' },
  { f: 8, hi: 'bright', lo: 'dark' },
  { f: 9, hi: 'heavy', lo: 'smooth' },
];

function kmeans(pts: number[][], k: number, iters = 60): number[] {  // k-means++ start (seeded), then Lloyd iterations
  const cents: number[][] = [pts[Math.floor(rand() * pts.length)]];
  while (cents.length < k) {
    const d = pts.map((p) => Math.min(...cents.map((c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2)));
    const total = d.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    let i = 0;
    while (r > d[i] && i < d.length - 1) r -= d[i++];
    cents.push([...pts[i]]);
  }
  let assign = new Array(pts.length).fill(0);
  for (let it = 0; it < iters; it++) {
    assign = pts.map((p) => {
      let best = 0;
      let bd = Infinity;
      cents.forEach((c, j) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
        if (d < bd) {
          bd = d;
          best = j;
        }
      });
      return best;
    });
    for (let j = 0; j < k; j++) {
      const m = pts.filter((_, i) => assign[i] === j);
      if (m.length) cents[j] = [m.reduce((a, p) => a + p[0], 0) / m.length, m.reduce((a, p) => a + p[1], 0) / m.length];
    }
  }
  return assign;
}

function nameRegions(members: number[][], songs: DiscoverFile['songs'], artists: string[][]): Omit<SoundRegion, 'x' | 'y' | 'id'>[] {
  const F = songs.map((s) => s.f as number[]);
  const stats = WORDS.map(({ f }) => {
    const xs = F.map((r) => r[f]);
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { m, sd: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1 };
  });
  const usedArtists = new Set<string>();
  return members.map((idx, c) => {
    const words = WORDS.map((w, k) => {
      const z = (idx.reduce((a, i) => a + F[i][w.f], 0) / idx.length - stats[k].m) / stats[k].sd;
      return { word: z >= 0 ? w.hi : w.lo, z: Math.abs(z) };
    })
      .filter((w): w is { word: string; z: number } => !!w.word && w.z > 0.25)
      .sort((a, b) => b.z - a.z)
      .slice(0, 2)
      .map((w) => w.word);
    // name after two well-known artists not already naming another region
    const fresh = artists[c].filter((a) => !usedArtists.has(a));
    const pick = (fresh.length >= 2 ? fresh : artists[c]).slice(0, 2);
    pick.forEach((a) => usedArtists.add(a));
    const character = words.length ? words.join(' and ') : 'in the middle of everything';
    const like = artists[c].slice(0, 4);
    return {
      name: pick.join(' · ') || `Region ${c + 1}`,
      description: `${character[0].toUpperCase()}${character.slice(1)} — sounds like ${like.join(', ')}.`,
    };
  });
}

async function main() {
  const file = JSON.parse(readFileSync(FILE, 'utf8')) as DiscoverFile;
  const cache: Record<string, (number | null)[] | null> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
  const need = file.songs.map((s) => s.id).filter((id) => !(id in cache));
  console.log(`${file.songs.length} songs · ${need.length} to fetch from AcousticBrainz`);
  for (let i = 0; i < need.length; i += 25) {
    const ids = need.slice(i, i + 25);
    const low = await getJson(`https://acousticbrainz.org/api/v1/low-level?recording_ids=${ids.join(';')}`);
    await sleep(1100);
    const high = await getJson(`https://acousticbrainz.org/api/v1/high-level?recording_ids=${ids.join(';')}`);
    await sleep(1100);
    for (const id of ids) {
      const lows = low?.[id] ? Object.values(low[id]).slice(0, 5) : [];
      const highs = high?.[id] ? Object.values(high[id]).slice(0, 5) : [];
      const raw = soundFeatures(lows, highs);
      cache[id] = raw ? raw.map((x) => (Number.isFinite(x) ? Math.round(x * 1e5) / 1e5 : null)) : null;
    }
    mkdirSync('node_modules/.cache', { recursive: true });
    writeFileSync(CACHE, JSON.stringify(cache));
    console.log(`fetched ${Math.min(i + 25, need.length)}/${need.length}`);
  }

  // standardise + weight
  const rows = file.songs.map((s) => (cache[s.id] ?? null)?.map((x) => (x === null ? NaN : x)) ?? null);
  const dims = SOUND_DIMS;
  const mean = Array.from({ length: dims }, (_, j) => {
    const xs = rows.flatMap((r) => (r && Number.isFinite(r[j]) ? [r[j]] : []));
    return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  });
  const sd = Array.from({ length: dims }, (_, j) => {
    const xs = rows.flatMap((r) => (r && Number.isFinite(r[j]) ? [r[j]] : []));
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean[j]) ** 2, 0) / Math.max(1, xs.length)) || 1;
  });
  const weight = soundWeights();
  const Z = rows.map((r) => (r ? r.map((x, j) => (Number.isFinite(x) ? ((x - mean[j]) / sd[j]) * weight[j] : 0)) : null));
  const have = Z.map((z, i) => ({ z, i })).filter((x) => x.z) as { z: number[]; i: number }[];
  console.log(`${have.length} songs have sound data`);
  // PCA
  const cov = Array.from({ length: dims }, () => new Array(dims).fill(0));
  for (const { z } of have) for (let a = 0; a < dims; a++) for (let b = a; b < dims; b++) cov[a][b] += z[a] * z[b];
  for (let a = 0; a < dims; a++) for (let b = a; b < dims; b++) cov[b][a] = cov[a][b] /= have.length;
  const eig = jacobiEigen(cov);
  const components = eig.vectors.slice(0, COMPONENTS);
  const explained = eig.values.slice(0, COMPONENTS).reduce((a, b) => a + b, 0) / eig.values.reduce((a, b) => a + Math.max(0, b), 0);
  console.log(`PCA: ${COMPONENTS} components explain ${(explained * 100).toFixed(1)}% of the variance`);
  const V = have.map(({ z }) => components.map((c) => c.reduce((acc, cj, j) => acc + cj * z[j], 0)));

  // t-SNE
  const Y = tsne(V);

  // orient: rotate / reflect so the map lines up with the old mood layout as far as it can
  const cat = catalogFromDiscover(file);
  const T = have.map(({ i }) => projectAnalysis(cat.analyses.get('lb:' + file.songs[i].id)!));
  let best = { err: Infinity, cos: 1, sin: 0, flip: 1, scale: 1 };
  const rms = (pts: { x: number; y: number }[]) => Math.sqrt(pts.reduce((a, p) => a + p.x * p.x + p.y * p.y, 0) / pts.length);
  const tRms = rms(T);
  const yRms = rms(Y.map((y) => ({ x: y[0], y: y[1] })));
  for (let deg = 0; deg < 360; deg++)
    for (const flip of [1, -1]) {
      const c = Math.cos((deg * Math.PI) / 180);
      const s = Math.sin((deg * Math.PI) / 180);
      const scale = tRms / yRms;
      let err = 0;
      for (let k = 0; k < Y.length; k++) {
        const x = Y[k][0] * flip;
        const y = Y[k][1];
        err += (scale * (c * x - s * y) - T[k].x) ** 2 + (scale * (s * x + c * y) - T[k].y) ** 2;
      }
      if (err < best.err) best = { err, cos: c, sin: s, flip, scale };
    }
  // a little more room than the mood layout had: sound clusters are tighter
  const spread = 1.25;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  have.forEach(({ i }, k) => {
    const x = Y[k][0] * best.flip;
    const y = Y[k][1];
    const song = file.songs[i] as any;
    song.xy = [r3(best.scale * spread * (best.cos * x - best.sin * y)), r3(best.scale * spread * (best.sin * x + best.cos * y))];
    song.v = V[k].map((x) => Math.round(x * 100) / 100);
  });
  // regions
  const pts = have.map(({ i }) => (file.songs[i] as any).xy as number[]);
  const K = 14;
  const assign = kmeans(pts, K);
  const members = Array.from({ length: K }, (_, c) => have.flatMap(({ i }, k) => (assign[k] === c ? [i] : [])));
  const artists = members.map((idx) => {
    const by = new Map<string, number>();
    for (const i of idx) by.set(file.songs[i].artist, (by.get(file.songs[i].artist) ?? 0) + file.songs[i].listens);
    return [...by].sort((a, b) => b[1] - a[1]).map(([a]) => a);
  });
  const named = nameRegions(members, file.songs, artists);
  const regions: SoundRegion[] = members.map((idx, c) => {
    const ps = idx.map((i) => (file.songs[i] as any).xy as number[]);
    return { id: 'snd' + c, ...named[c], x: r3(ps.reduce((a, p) => a + p[0], 0) / ps.length), y: r3(ps.reduce((a, p) => a + p[1], 0) / ps.length) };
  });
  for (const r of regions) console.log(`region: ${r.name} — ${r.description}`);
  (file as any).regions = regions;

  const spec: SoundSpec = {
    dims,
    mean: mean.map((x) => Math.round(x * 1e5) / 1e5),
    sd: sd.map((x) => Math.round(x * 1e5) / 1e5),
    weight: weight.map((x) => Math.round(x * 1e5) / 1e5),
    components: components.map((c) => c.map((x) => Math.round(x * 1e5) / 1e5)),
  };
  (file as any).sound = spec;
  file.sources = { ...file.sources, layout: 'Sound map: AcousticBrainz timbre, spectrum, rhythm and style features → PCA → t-SNE (scripts/build-discover-sound.ts)' } as any;
  writeFileSync(FILE, JSON.stringify(file));
  console.log(`wrote the sound map for ${have.length} songs`);
}

void main();
