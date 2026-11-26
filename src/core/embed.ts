import path from 'node:path';
import { dataDir } from './db';
import { DIM } from './schema';

type Extractor = (
  texts: string[],
  opts: { pooling: 'cls' | 'mean'; normalize: boolean },
) => Promise<{ data: Float32Array; dims: number[] }>;

let extractor: Promise<Extractor> | null = null;

// Chosen by benchmark (see tests/router.test.ts): bge-base separated topics far better than
// MiniLM / bge-small, especially with the query instruction on short descriptions.
export const MODEL_ID = 'Xenova/bge-base-en-v1.5';
export const MODEL_KEY = `${MODEL_ID}:fp32:cls:q-branch`;
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

async function load(): Promise<Extractor> {
  const t = await import('@huggingface/transformers');
  t.env.cacheDir = process.env.BRAINDUMP_MODELS ?? path.join(dataDir(), 'models');
  return (await t.pipeline('feature-extraction', MODEL_ID, { dtype: 'fp32' })) as unknown as Extractor;
}

/** Embedding for short "what am I looking for" text: branch descriptions and search queries. */
export async function embedQuery(text: string): Promise<Float32Array> {
  return embed(QUERY_PREFIX + text);
}

/** Start loading the model in the background (first run downloads ~440 MB once). */
export function warmup(): void {
  void embedMany(['warmup']).catch(() => {});
}

/** L2-normalised sentence embeddings, one per input text. Runs fully locally. */
export async function embedMany(texts: string[]): Promise<Float32Array[]> {
  if (!texts.length) return [];
  extractor ??= load();
  const ex = await extractor;
  const out = await ex(
    texts.map((t) => t.slice(0, 2000)),
    { pooling: 'cls', normalize: true },
  );
  const res: Float32Array[] = [];
  for (let i = 0; i < texts.length; i++) res.push(out.data.slice(i * DIM, (i + 1) * DIM));
  return res;
}

export async function embed(text: string): Promise<Float32Array> {
  return (await embedMany([text]))[0];
}

export function toBlob(v: Float32Array): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

export function fromBlob(b: Buffer | Uint8Array | null | undefined): Float32Array | null {
  if (!b) return null;
  const copy = new Uint8Array(b);
  return new Float32Array(copy.buffer, 0, copy.byteLength / 4);
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

export function mean(vs: Float32Array[]): Float32Array {
  const out = new Float32Array(DIM);
  for (const v of vs) for (let i = 0; i < DIM; i++) out[i] += v[i];
  if (vs.length) for (let i = 0; i < DIM; i++) out[i] /= vs.length;
  return out;
}
