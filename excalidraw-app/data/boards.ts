/**
 * Multiple boards, stored in this browser.
 *
 * The active board is picked once per page load (from `#board=<id>`, else the
 * last opened one) and never changes afterwards: switching boards reloads the
 * page. That way a pending save, or the undo history, can't end up in another
 * board, and two tabs can have different boards open.
 *
 * ponytail: scenes share localStorage's ~5MB quota (images are in IndexedDB).
 * Move scenes to IndexedDB or a server if that gets tight.
 */

import { randomId } from "@excalidraw/common";

import { STORAGE_KEYS } from "../app_constants";

export type Board = { id: string; name: string; updatedAt: number };

const BOARDS_KEY = "excalidraw-boards";
const LAST_BOARD_KEY = "excalidraw-last-board";

/** uses the original, unsuffixed storage keys, so that a drawing made before
 * there were boards becomes the first board */
const DEFAULT_BOARD_ID = "default";

const SCENE_KEYS = [
  STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
  STORAGE_KEYS.LOCAL_STORAGE_APP_STATE,
  STORAGE_KEYS.VERSION_DATA_STATE,
];

export const getBoards = (): Board[] => {
  try {
    const boards = JSON.parse(localStorage.getItem(BOARDS_KEY) || "null");
    if (Array.isArray(boards) && boards.length) {
      return boards;
    }
  } catch (error: any) {
    // Unable to access localStorage
    console.error(error);
  }
  return [{ id: DEFAULT_BOARD_ID, name: "My board", updatedAt: Date.now() }];
};

const setBoards = (boards: Board[]) => {
  localStorage.setItem(BOARDS_KEY, JSON.stringify(boards));
};

export const hasBoard = (id: string) =>
  getBoards().some((board) => board.id === id);

export const getBoardIdFromUrl = () =>
  window.location.hash.match(/^#board=([\w-]+)$/)?.[1] ?? null;

export const getBoardUrl = (id: string) => `#board=${id}`;

const resolveActiveBoardId = () => {
  const boards = getBoards();
  let lastBoardId: string | null = null;
  try {
    lastBoardId = localStorage.getItem(LAST_BOARD_KEY);
  } catch (error: any) {
    console.error(error);
  }
  return (
    [getBoardIdFromUrl(), lastBoardId].find((id) =>
      boards.some((board) => board.id === id),
    ) ?? boards[0].id
  );
};

export const activeBoardId = resolveActiveBoardId();

export const boardStorageKey = (key: string, boardId = activeBoardId) =>
  boardId === DEFAULT_BOARD_ID ? key : `${key}:${boardId}`;

const updateTitle = () => {
  const board = getBoards().find((board) => board.id === activeBoardId);
  if (board) {
    document.title = `${board.name} | Excalidraw`;
  }
};

/** remembers the active board, and shows it in the URL and the tab title */
export const initActiveBoard = () => {
  try {
    setBoards(getBoards());
    localStorage.setItem(LAST_BOARD_KEY, activeBoardId);
  } catch (error: any) {
    console.error(error);
  }
  // leave other hashes (#json, #url, #addLibrary) to their handlers
  if (!window.location.hash || getBoardIdFromUrl()) {
    window.history.replaceState(
      window.history.state,
      "",
      getBoardUrl(activeBoardId),
    );
  }
  updateTitle();
};

export const createBoard = (name: string): Board => {
  const board = {
    id: randomId(),
    name: name.trim() || "Untitled board",
    updatedAt: Date.now(),
  };
  setBoards([...getBoards(), board]);
  return board;
};

const updateBoard = (id: string, update: Partial<Omit<Board, "id">>) => {
  setBoards(
    getBoards().map((board) =>
      board.id === id ? { ...board, ...update } : board,
    ),
  );
};

export const touchBoard = (id: string) =>
  updateBoard(id, { updatedAt: Date.now() });

export const renameBoard = (id: string, name: string) => {
  if (name.trim()) {
    updateBoard(id, { name: name.trim() });
    updateTitle();
  }
};

/** the last board can't be deleted */
export const deleteBoard = (id: string) => {
  const boards = getBoards().filter((board) => board.id !== id);
  if (!boards.length) {
    return;
  }
  // first, so that a tab that has the board open stops saving it
  setBoards(boards);
  for (const key of SCENE_KEYS) {
    localStorage.removeItem(boardStorageKey(key, id));
  }
};

export type StoredScene = { elements: string; appState: string };

export const readBoardScene = (id: string): StoredScene => ({
  elements:
    localStorage.getItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, id),
    ) || "[]",
  appState:
    localStorage.getItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE, id),
    ) || "{}",
});

/** throws, and leaves no board behind, if the storage is full */
export const createBoardFromScene = (
  name: string,
  scene: StoredScene,
): Board => {
  const board = createBoard(name);
  try {
    localStorage.setItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, board.id),
      scene.elements,
    );
    localStorage.setItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE, board.id),
      scene.appState,
    );
  } catch (error: any) {
    deleteBoard(board.id);
    throw error;
  }
  return board;
};

/** Images used on any board. Reads the raw JSON, so that a scene that doesn't
 * parse still keeps its images. */
export const getFileIdsOfAllBoards = (): string[] =>
  getBoards().flatMap((board) =>
    [...readBoardScene(board.id).elements.matchAll(/"fileId":"([^"]+)"/g)].map(
      (match) => match[1],
    ),
  );
