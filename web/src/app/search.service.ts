import { Injectable, computed, signal } from '@angular/core';
import type { ClipState, FromWorker, Icon, IconData, ToWorker } from './shared';

/** How far above the average CLIP score (in standard deviations) an icon has to be to count as a match. */
const MEANING_CUTOFF = 2.5;
/** At most this many icons that only match by meaning. */
const MEANING_LIMIT = 250;
/** A name match is worth this many standard deviations of CLIP score. */
const NAME_WEIGHT = 6;

export interface Result {
  icon: Icon;
  index: number;
  /** true when the name doesn't match and it's only here because CLIP thinks it looks right */
  byMeaning: boolean;
}

interface Entry {
  icon: Icon;
  words: string[];
  joined: string;
}

const tokenize = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** 0..1 for how well a token matches an icon's words. */
function tokenScore(token: string, e: Entry): number {
  let best = 0;
  for (const w of e.words) {
    if (w === token) return 1;
    // "fi" from "sci-fi" would match half the list as a prefix
    if (token.length < 3) continue;
    if (w.startsWith(token)) best = Math.max(best, 0.8);
    else if (w.includes(token)) best = Math.max(best, 0.5);
    else if (token.length >= 4 && token.startsWith(w) && w.length >= 3) best = Math.max(best, 0.5); // "swords" vs "sword"
  }
  if (!best && token.length >= 3 && e.joined.includes(token)) best = 0.4;
  return best;
}

@Injectable({ providedIn: 'root' })
export class SearchService {
  readonly data = signal<IconData | null>(null);
  readonly error = signal<string | null>(null);
  readonly query = signal('');
  readonly author = signal('');

  readonly vectors = signal<'idle' | 'loading' | 'ready' | 'missing'>('idle');
  readonly model = signal<ClipState>('idle');
  readonly modelProgress = signal(0);
  readonly modelError = signal<string | null>(null);

  /** CLIP scores for the text they were computed for */
  private readonly clip = signal<{ text: string; scores: Float32Array; mean: number; sd: number } | null>(null);
  readonly similar = signal<{ index: number; results: Result[] } | null>(null);

  private entries: Entry[] = [];
  private worker: Worker | null = null;
  private seq = 0;
  private clipTimer: ReturnType<typeof setTimeout> | undefined;

  readonly icons = computed(() => this.data()?.icons ?? []);
  readonly authors = computed(() => [...new Set(this.icons().map((i) => i.author))].sort());
  readonly normalizedQuery = computed(() => tokenize(this.query()).join(' '));
  readonly semanticPending = computed(() => {
    const q = this.normalizedQuery();
    return !!q && this.model() !== 'unavailable' && this.vectors() !== 'missing' && this.clip()?.text !== q;
  });

  readonly results = computed<Result[]>(() => {
    const icons = this.icons();
    const tokens = tokenize(this.query());
    const author = this.author();
    const inAuthor = (i: Icon) => !author || i.author === author;

    if (!tokens.length) {
      const out: Result[] = [];
      icons.forEach((icon, index) => inAuthor(icon) && out.push({ icon, index, byMeaning: false }));
      return out;
    }

    const phrase = tokens.join('-');
    const clip = this.clip();
    const useClip = clip && clip.text === tokens.join(' ') ? clip : null;
    const scored: { index: number; score: number; byMeaning: boolean }[] = [];
    let meaningOnly = 0;

    for (let index = 0; index < this.entries.length; index++) {
      const e = this.entries[index];
      if (!inAuthor(e.icon)) continue;
      let name = 0;
      for (const t of tokens) name += tokenScore(t, e);
      name /= tokens.length;
      if (e.icon.id === phrase || e.icon.name === phrase) name += 0.5;
      else if (e.joined.startsWith(phrase)) name += 0.2;

      if (useClip) {
        const z = (useClip.scores[index] - useClip.mean) / useClip.sd;
        if (name > 0 || z >= MEANING_CUTOFF) scored.push({ index, score: name * NAME_WEIGHT + z, byMeaning: name === 0 });
      } else if (name > 0) {
        scored.push({ index, score: name, byMeaning: false });
      }
    }

    scored.sort((a, b) => b.score - a.score || (icons[a.index].id < icons[b.index].id ? -1 : 1));
    const out: Result[] = [];
    for (const s of scored) {
      if (s.byMeaning && ++meaningOnly > MEANING_LIMIT) continue;
      out.push({ icon: icons[s.index], index: s.index, byMeaning: s.byMeaning });
    }
    return out;
  });

  async load() {
    try {
      const res = await fetch('data/icons.json');
      if (!res.ok) throw new Error(`couldn't load the icon list (${res.status})`);
      const data = (await res.json()) as IconData;
      this.entries = data.icons.map((icon) => {
        const words = [...tokenize(icon.id), ...tokenize(icon.author)];
        return { icon, words, joined: icon.id };
      });
      this.data.set(data);
      if (!data.model) this.vectors.set('missing');
    } catch (err) {
      this.error.set(String((err as Error).message ?? err));
    }
  }

  /** Start loading CLIP (vectors first, then the text model). Safe to call more than once. */
  warmUp() {
    const data = this.data();
    if (this.worker || !data?.model || typeof Worker === 'undefined') return;
    this.vectors.set('loading');
    this.worker = new Worker(new URL('./clip.worker', import.meta.url), { type: 'module' });
    this.worker.addEventListener('message', ({ data: msg }: MessageEvent<FromWorker>) => this.onMessage(msg));
    this.send({ type: 'init', model: data.model, count: data.icons.length, dim: data.dim });
  }

  setQuery(q: string) {
    this.query.set(q);
    clearTimeout(this.clipTimer);
    const text = tokenize(q).join(' ');
    if (!text) return;
    this.warmUp();
    // name matches show right away; CLIP runs once typing pauses
    this.clipTimer = setTimeout(() => this.worker && this.send({ type: 'query', seq: ++this.seq, text }), 200);
  }

  findSimilar(index: number) {
    this.similar.set(null);
    this.warmUp();
    this.send({ type: 'similar', seq: ++this.seq, index });
  }

  private send(msg: ToWorker) {
    this.worker?.postMessage(msg);
  }

  private onMessage(msg: FromWorker) {
    switch (msg.type) {
      case 'vectors':
        this.vectors.set(msg.ok ? 'ready' : 'missing');
        if (!msg.ok) this.model.set('unavailable');
        break;
      case 'model':
        this.model.set(msg.state);
        if (msg.progress !== undefined) this.modelProgress.set(msg.progress);
        if (msg.error) this.modelError.set(msg.error);
        break;
      case 'query': {
        let sum = 0, sq = 0;
        for (const s of msg.scores) { sum += s; sq += s * s; }
        const mean = sum / msg.scores.length;
        const sd = Math.sqrt(Math.max(sq / msg.scores.length - mean * mean, 1e-9));
        this.clip.set({ text: msg.text, scores: msg.scores, mean, sd });
        break;
      }
      case 'similar': {
        const icons = this.icons();
        const order = Array.from(msg.scores.keys()).filter((i) => i !== msg.index);
        order.sort((a, b) => msg.scores[b] - msg.scores[a]);
        this.similar.set({
          index: msg.index,
          results: order.slice(0, 24).map((index) => ({ icon: icons[index], index, byMeaning: true })),
        });
        break;
      }
    }
  }
}
