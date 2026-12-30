/**
 * Syncs the boards with the database behind `/api`, once signed in.
 *
 * The boards in localStorage stay what the editor works with, so it's all the
 * same when offline. The server counts a board's versions, and this browser
 * remembers which one it has. A board that changed on both sides is kept twice:
 * the server's version stays, this browser's becomes a "conflict copy".
 */

import { dataURLToFile, getDataURL } from "@excalidraw/excalidraw/data/blob";
import { debounce } from "@excalidraw/common";
import { getMany, keys, set } from "idb-keyval";

import type { BinaryFileData } from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";

import {
  activeBoardId,
  bumpVersion,
  createBoard,
  createBoardFromScene,
  DEFAULT_BOARD_ID,
  deleteBoard,
  getBoard,
  getBoards,
  getFileIds,
  hasBoard,
  isSameDrawing,
  putBoard,
  readBoardScene,
  serializeSharedAppState,
  setLastBoard,
  writeBoardScene,
} from "./boards";
import { filesStore, LocalData } from "./LocalData";

import type { Board } from "./boards";

const SYNC_KEY = "excalidraw-sync";
const SYNC_DELAY = 3000;

/** exists only while signed in */
type SyncState = {
  /** what this browser has of the server's boards. A board whose `updatedAt`
   * differs has changes to push. */
  boards: Record<string, { version: number; updatedAt: number }>;
  /** deleted here, but not on the server yet */
  deleted: string[];
};

type RemoteBoard = Board & { version: number; deleted: boolean };

export type SyncStatus =
  | { state: "off" }
  | { state: "syncing" }
  | { state: "synced"; at: number }
  | { state: "error"; message: string; isSignedOut: boolean };

const readState = (): SyncState | null => {
  try {
    return JSON.parse(localStorage.getItem(SYNC_KEY) || "null");
  } catch (error: any) {
    console.error(error);
    return null;
  }
};

const updateState = (update: (state: SyncState) => void) => {
  const state = readState();
  // signed out meanwhile
  if (state) {
    update(state);
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
  }
};

export const isSyncOn = () => !!readState();

export const syncStatusAtom = atom<SyncStatus>(
  isSyncOn() ? { state: "syncing" } : { state: "off" },
);

const setStatus = (status: SyncStatus) =>
  appJotaiStore.set(syncStatusAtom, status);

let handlers = {
  /** the active board was changed, or deleted, by a sync */
  onActiveBoardChange: () => {},
  onConflict: (_copyName: string) => {},
};

export const setSyncHandlers = (nextHandlers: typeof handlers) => {
  handlers = nextHandlers;
};

class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const request = async (path: string, init?: RequestInit) => {
  const response = await fetch(`/api/${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(
      response.status === 413
        ? "A board or an image is too large to sync."
        : body?.error || `Sync failed (${response.status}).`,
      response.status,
    );
  }
  return response;
};

const postJSON = (path: string, body: unknown) =>
  request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const hasChanges = (board: Board) =>
  readState()?.boards[board.id]?.updatedAt !== board.updatedAt;

const serializeScene = (id: string) => {
  const { elements, appState } = readBoardScene(id);
  return `{"elements":${elements},"appState":${serializeSharedAppState(
    JSON.parse(appState),
  )}}`;
};

const uploadFiles = async (ids: string[]) => {
  if (!ids.length) {
    return;
  }
  const { missing } = await (await postJSON("files", { ids })).json();
  for (const file of await getMany<BinaryFileData | undefined>(
    missing,
    filesStore,
  )) {
    if (file) {
      const params = new URLSearchParams({ id: file.id, type: file.mimeType });
      await request(`files?${params}`, {
        method: "PUT",
        body: dataURLToFile(file.dataURL),
      });
    }
  }
};

const downloadFiles = async (ids: string[]) => {
  const stored = new Set(await keys(filesStore));
  for (const id of ids.filter((id) => !stored.has(id))) {
    let response;
    try {
      response = await request(`files?id=${encodeURIComponent(id)}`);
    } catch (error: any) {
      if (error.status === 404) {
        continue;
      }
      throw error;
    }
    const mimeType = response.headers.get("X-Image-Type")!;
    const dataURL = await getDataURL(
      new Blob([await response.arrayBuffer()], { type: mimeType }),
    );
    const now = Date.now();
    await set(
      id,
      { id, dataURL, mimeType, created: now, lastRetrieved: now },
      filesStore,
    );
  }
};

const pullBoard = async (id: string) => {
  const remote = await (await request(`boards?id=${id}`)).json();
  const scene = JSON.parse(remote.scene);
  await downloadFiles(getFileIds(remote.scene));

  // No `await` from here on, so that no edit can get in between.
  LocalData.flushSave();
  if (readState()?.deleted.includes(id)) {
    return;
  }
  const local = getBoard(id);
  if (
    local &&
    hasChanges(local) &&
    (local.name !== remote.name ||
      !isSameDrawing(readBoardScene(id), {
        elements: JSON.stringify(scene.elements),
        appState: JSON.stringify(scene.appState),
      }))
  ) {
    const copy = createBoardFromScene(
      `${local.name} (conflict copy)`,
      readBoardScene(id),
    );
    handlers.onConflict(copy.name);
  }
  writeBoardScene(id, {
    elements: JSON.stringify(scene.elements),
    // keeps this browser's scroll, zoom, ...
    appState: JSON.stringify({
      ...JSON.parse(readBoardScene(id).appState),
      ...scene.appState,
    }),
  });
  bumpVersion(STORAGE_KEYS.VERSION_FILES);
  const { name, updatedAt, version } = remote;
  putBoard({ id, name, updatedAt });
  updateState((state) => {
    state.boards[id] = { version, updatedAt };
  });
  if (id === activeBoardId) {
    handlers.onActiveBoardChange();
  }
};

/** for a board that was deleted on another device */
const removeBoard = (board: Board) => {
  LocalData.flushSave();
  if (hasChanges(getBoard(board.id)!)) {
    const copy = createBoardFromScene(
      `${board.name} (recovered)`,
      readBoardScene(board.id),
    );
    handlers.onConflict(copy.name);
  }
  if (getBoards().length === 1) {
    createBoard("");
  }
  deleteBoard(board.id);
  updateState((state) => {
    delete state.boards[board.id];
  });
};

/** Gives the default board an id of its own, or drops it if it's empty and
 * there are others. */
const settleDefaultBoard = () => {
  const board = getBoard(DEFAULT_BOARD_ID);
  if (!board) {
    return;
  }
  LocalData.flushSave();
  const scene = readBoardScene(board.id);
  if (scene.elements !== "[]" || getBoards().length === 1) {
    const { id } = createBoardFromScene(board.name, scene);
    if (activeBoardId === DEFAULT_BOARD_ID) {
      setLastBoard(id);
    }
  }
  deleteBoard(board.id);
};

const pushBoard = async (board: Board) => {
  const { id, name, updatedAt } = board;
  const scene = serializeScene(id);
  await uploadFiles(getFileIds(scene));
  const params = new URLSearchParams({
    id,
    name,
    updatedAt: String(updatedAt),
    base: String(readState()?.boards[id]?.version ?? 0),
  });
  const { version } = await (
    await request(`boards?${params}`, { method: "PUT", body: scene })
  ).json();
  updateState((state) => {
    state.boards[id] = { version, updatedAt };
  });
};

const syncOnce = async () => {
  for (const id of readState()?.deleted ?? []) {
    await request(`boards?id=${id}`, { method: "DELETE" });
    updateState((state) => {
      state.deleted = state.deleted.filter((other) => other !== id);
      delete state.boards[id];
    });
  }

  const remoteBoards: RemoteBoard[] = await (await request("boards")).json();
  for (const { id, version, deleted } of remoteBoards) {
    if (!deleted && readState()?.boards[id]?.version !== version) {
      await pullBoard(id);
    }
  }
  for (const { id, deleted } of remoteBoards) {
    const local = deleted && getBoard(id);
    if (local) {
      removeBoard(local);
    }
  }
  settleDefaultBoard();
  if (!hasBoard(activeBoardId)) {
    // reloads the page, which syncs the rest
    handlers.onActiveBoardChange();
    return;
  }

  let firstError: any = null;
  for (const { id } of getBoards()) {
    const board = getBoard(id);
    if (board && hasChanges(board)) {
      try {
        await pushBoard(board);
      } catch (error: any) {
        // one board that's too large doesn't keep the others from syncing
        if (error.status !== 413) {
          throw error;
        }
        firstError ??= error;
      }
    }
  }
  if (firstError) {
    throw firstError;
  }
};

const runSync = async () => {
  setStatus({ state: "syncing" });
  try {
    const syncTwice = async () => {
      try {
        await syncOnce();
      } catch (error: any) {
        if (error.status !== 409) {
          throw error;
        }
        // changed on another device since we listed the boards
        await syncOnce();
      }
    };
    // one tab at a time
    await (navigator.locks
      ? navigator.locks.request("excalidraw-sync", syncTwice)
      : syncTwice());
    setStatus({ state: "synced", at: Date.now() });
    // edited while syncing
    scheduleSync();
  } catch (error: any) {
    console.error(error);
    setStatus({
      state: "error",
      message:
        error instanceof TypeError
          ? "Can't reach the server. Your changes are saved here, and sync later."
          : error.name === "QuotaExceededError"
          ? "Your browser's storage is full. Delete some boards to sync."
          : error.message,
      isSignedOut: error.status === 401,
    });
  }
};

let currentSync: Promise<void> | null = null;

export const syncBoards = async () => {
  if (isSyncOn()) {
    currentSync ??= runSync().finally(() => {
      currentSync = null;
    });
    await currentSync;
  }
};

/** pushes local changes, if there are any, once they pause */
export const scheduleSync = debounce(() => {
  const state = readState();
  if (state && (state.deleted.length || getBoards().some(hasChanges))) {
    syncBoards();
  }
}, SYNC_DELAY);

export const deleteSyncedBoard = (id: string) => {
  updateState((state) => {
    if (state.boards[id]) {
      state.deleted.push(id);
    }
  });
  deleteBoard(id);
};

export const signIn = async (password: string) => {
  await postJSON("session", { password });
  if (!isSyncOn()) {
    const state: SyncState = { boards: {}, deleted: [] };
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
  }
  await syncBoards();
};

/** the boards stay in this browser */
export const signOut = async () => {
  await request("session", { method: "DELETE" });
  localStorage.removeItem(SYNC_KEY);
  setStatus({ state: "off" });
};
