/** One icon in data/icons.json. */
export interface Icon {
  id: string;
  name: string;
  author: string;
  size: string;
  codepoint: number;
}

export interface IconData {
  builtAt: string;
  model: string | null;
  dim: number;
  icons: Icon[];
}

export type ClipState = 'idle' | 'loading' | 'ready' | 'unavailable';

/** Messages from the page to the CLIP worker. */
export type ToWorker =
  | { type: 'init'; model: string; count: number; dim: number }
  | { type: 'query'; seq: number; text: string }
  | { type: 'similar'; seq: number; index: number };

/** Messages from the CLIP worker to the page. */
export type FromWorker =
  | { type: 'vectors'; ok: boolean }
  | { type: 'model'; state: ClipState; progress?: number; error?: string }
  | { type: 'query'; seq: number; text: string; scores: Float32Array }
  | { type: 'similar'; seq: number; index: number; scores: Float32Array };
