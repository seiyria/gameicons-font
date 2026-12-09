/// <reference lib="webworker" />
// Search by meaning. Icon vectors come from the nightly build (CLIP image embeddings); here we only have to
// embed the search text with the matching CLIP text model, then score every icon with a dot product.
import type { FromWorker, ToWorker } from './shared';

const TEMPLATES = ['{}', 'an icon of {}', 'a black and white icon of {}', 'a silhouette of {}'];

let vectors: Float32Array | null = null;
let count = 0;
let dim = 512;
let modelId = '';
let textP: Promise<{ tok: any; model: any }> | null = null;
const textCache = new Map<string, Float32Array>();
let latestQuery = 0;

const post = (msg: FromWorker, transfer: Transferable[] = []) => postMessage(msg, transfer);

async function loadVectors() {
  try {
    const res = await fetch('data/embeddings.bin');
    if (!res.ok) throw new Error(String(res.status));
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== count * 4 + count * dim) throw new Error('embeddings.bin does not match icons.json');
    const scales = new Float32Array(buf, 0, count);
    const q = new Int8Array(buf, count * 4);
    vectors = new Float32Array(count * dim);
    for (let r = 0; r < count; r++) {
      const s = scales[r];
      for (let i = 0; i < dim; i++) vectors[r * dim + i] = q[r * dim + i] * s;
    }
    post({ type: 'vectors', ok: true });
  } catch (err) {
    console.warn('no CLIP vectors', err);
    post({ type: 'vectors', ok: false });
  }
}

function loadModel() {
  return (textP ??= (async () => {
    post({ type: 'model', state: 'loading', progress: 0 });
    const t = await import('@huggingface/transformers');
    // a copy under models/ (handy offline, see the README) is used first, otherwise the Hugging Face hub
    // a path, not a URL: transformers.js joins it with path rules, which would mangle `https://`
    t.env.localModelPath = new URL('models/', self.location.href).pathname;
    const local = await fetch(`${t.env.localModelPath}${modelId}/onnx/text_model.onnx`, { method: 'HEAD' })
      .then((r) => r.ok && !(r.headers.get('content-type') ?? '').includes('text/html'))
      .catch(() => false);
    t.env.allowLocalModels = local;
    t.env.allowRemoteModels = !local;

    // progress over the files that report a size (the .onnx dominates)
    const files = new Map<string, { loaded: number; total: number }>();
    const progress_callback = (p: any) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, { loaded: p.loaded, total: p.total });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      post({ type: 'model', state: 'loading', progress: total ? loaded / total : 0 });
    };
    const tok = await t.AutoTokenizer.from_pretrained(modelId, { progress_callback });
    const model = await t.CLIPTextModelWithProjection.from_pretrained(modelId, {
      dtype: local ? 'fp32' : 'q8',
      device: 'wasm',
      progress_callback,
    } as any);
    post({ type: 'model', state: 'ready' });
    return { tok, model };
  })().catch((err) => {
    console.error(err);
    post({ type: 'model', state: 'unavailable', error: String(err?.message ?? err) });
    throw err;
  }));
}

function normalize(v: Float32Array) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= s;
  return v;
}

async function embedText(text: string): Promise<Float32Array> {
  const hit = textCache.get(text);
  if (hit) return hit;
  const { tok, model } = await loadModel();
  const prompts = TEMPLATES.map((tpl) => tpl.replace('{}', text));
  const { text_embeds } = await model(tok(prompts, { padding: true, truncation: true }));
  const flat = text_embeds.data as Float32Array;
  const acc = new Float32Array(dim);
  for (let p = 0; p < prompts.length; p++) {
    const v = normalize(flat.slice(p * dim, (p + 1) * dim));
    for (let i = 0; i < dim; i++) acc[i] += v[i];
  }
  const v = normalize(acc);
  textCache.set(text, v);
  return v;
}

function scoreAll(v: Float32Array, offset = 0): Float32Array {
  const out = new Float32Array(count);
  const all = vectors!;
  for (let r = 0; r < count; r++) {
    let s = 0;
    const base = r * dim;
    for (let i = 0; i < dim; i++) s += all[base + i] * v[offset + i];
    out[r] = s;
  }
  return out;
}

let vectorsP: Promise<void> | null = null;

addEventListener('message', async ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'init') {
    count = data.count;
    dim = data.dim;
    modelId = data.model;
    vectorsP ??= loadVectors();
    await vectorsP;
    if (vectors) loadModel().catch(() => {});
    return;
  }
  await vectorsP;
  if (!vectors) return;

  if (data.type === 'query') {
    latestQuery = data.seq;
    try {
      const v = await embedText(data.text);
      // the user kept typing while the model ran: skip the scoring for stale queries
      if (data.seq !== latestQuery) return;
      const scores = scoreAll(v);
      post({ type: 'query', seq: data.seq, text: data.text, scores }, [scores.buffer]);
    } catch {
      /* reported through the model state */
    }
  } else if (data.type === 'similar') {
    const scores = scoreAll(vectors.slice(data.index * dim, (data.index + 1) * dim));
    post({ type: 'similar', seq: data.seq, index: data.index, scores }, [scores.buffer]);
  }
});
