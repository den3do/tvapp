'use strict';

const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const DEFAULT_DATA_FILE = path.join(process.cwd(), 'data', 'watchlist.json');
const GIST_FILENAME = 'watchlist.json';
const CACHE_TTL_MS = 5000;

let writeQueue = Promise.resolve();
let gistCache = { data: null, ts: 0 };

function getDataFilePath() {
  if (process.env.DATA_FILE) return path.resolve(process.env.DATA_FILE);
  if (process.env.VERCEL) return path.join(os.tmpdir(), 'tvapp-watchlist.json');
  return DEFAULT_DATA_FILE;
}

function isGistEnabled() {
  return Boolean(process.env.GITHUB_TOKEN && process.env.GIST_ID);
}

function getStorageInfo() {
  if (isGistEnabled()) {
    return { mode: 'github-gist', location: `Gist:${process.env.GIST_ID}` };
  }
  if (process.env.VERCEL) {
    return { mode: 'vercel-tmp', location: getDataFilePath() };
  }
  return { mode: 'local-json', location: getDataFilePath() };
}

function createDefaultState() {
  return {
    locked: false,
    updatedAt: new Date().toISOString(),
    items: [],
  };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultState();
  return {
    locked: Boolean(raw.locked),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    items: Array.isArray(raw.items) ? raw.items : [],
  };
}

async function readLocalState() {
  const filePath = getDataFilePath();
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return normalizeState(JSON.parse(content));
  } catch (err) {
    if (err.code === 'ENOENT') {
      return createDefaultState();
    }
    throw err;
  }
}

async function writeLocalState(state) {
  const filePath = getDataFilePath();
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readGistState() {
  const now = Date.now();
  if (gistCache.data && now - gistCache.ts < CACHE_TTL_MS) {
    return structuredClone(gistCache.data);
  }
  const gistId = process.env.GIST_ID;
  const token = process.env.GITHUB_TOKEN;
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TVAPP-Watchlist/1.0',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`讀取 GitHub Gist 失敗 (${res.status})`);
  }
  const json = await res.json();
  const fileObj = json.files && json.files[GIST_FILENAME];
  let parsed = createDefaultState();
  if (fileObj && typeof fileObj.content === 'string' && fileObj.content.trim()) {
    parsed = normalizeState(JSON.parse(fileObj.content));
  }
  gistCache = { data: parsed, ts: Date.now() };
  return structuredClone(parsed);
}

async function writeGistState(state) {
  const gistId = process.env.GIST_ID;
  const token = process.env.GITHUB_TOKEN;
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'TVAPP-Watchlist/1.0',
    },
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(state, null, 2),
        },
      },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`寫入 GitHub Gist 失敗 (${res.status})`);
  }
  gistCache = { data: structuredClone(state), ts: Date.now() };
}

async function getState() {
  if (isGistEnabled()) {
    return readGistState();
  }
  return readLocalState();
}

function saveState(nextState) {
  const prepared = normalizeState({
    ...nextState,
    updatedAt: new Date().toISOString(),
  });
  const task = writeQueue.then(async () => {
    if (isGistEnabled()) {
      await writeGistState(prepared);
    } else {
      await writeLocalState(prepared);
    }
    return prepared;
  });
  writeQueue = task.catch(() => {});
  return task;
}

function mutateState(mutator) {
  const task = writeQueue.then(async () => {
    const current = await getState();
    const result = await mutator(current);
    const nextState = normalizeState({
      ...(result && result.state ? result.state : current),
      updatedAt: new Date().toISOString(),
    });
    if (isGistEnabled()) {
      await writeGistState(nextState);
    } else {
      await writeLocalState(nextState);
    }
    return { state: nextState, extra: result ? result.extra : undefined };
  });
  writeQueue = task.catch(() => {});
  return task;
}

module.exports = {
  getState,
  saveState,
  mutateState,
  getStorageInfo,
};
