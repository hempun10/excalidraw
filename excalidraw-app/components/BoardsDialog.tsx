import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import { IconButton } from "@excalidraw/excalidraw/components/IconButton";
import { TextField } from "@excalidraw/excalidraw/components/TextField";
import {
  checkIcon,
  DuplicateIcon,
  pencilIcon,
  TrashIcon,
} from "@excalidraw/excalidraw/components/icons";
import { fileOpen, fileSave } from "@excalidraw/excalidraw/data/filesystem";
import { KEYS } from "@excalidraw/common";
import clsx from "clsx";
import { useEffect, useState } from "react";

import { useAtomValue } from "../app-jotai";
import {
  activeBoardId,
  createBoard,
  createBoardFromScene,
  getBoards,
  readBoardScene,
  renameBoard,
  sortByLatest,
} from "../data/boards";
import { createBackup, restoreBackup } from "../data/boardsBackup";
import { LocalData } from "../data/LocalData";
import {
  deleteSyncedBoard,
  isSyncOn,
  scheduleSync,
  signIn,
  signOut,
  syncBoards,
  syncStatusAtom,
} from "../data/sync";

import "./BoardsDialog.scss";

import type { Board } from "../data/boards";

const SyncSection = ({ onError }: { onError: (message: string) => void }) => {
  const status = useAtomValue(syncStatusAtom);
  const [password, setPassword] = useState("");

  if (
    status.state === "off" ||
    (status.state === "error" && status.isSignedOut)
  ) {
    const submit = async () => {
      try {
        await signIn(password);
        setPassword("");
      } catch (error: any) {
        onError(
          error instanceof TypeError
            ? "Can't reach the server. Check your connection."
            : error.message,
        );
      }
    };
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="BoardsDialog__note">
          {status.state === "off"
            ? "Boards are saved only in this browser. Sign in to sync them across your devices."
            : status.message}
        </p>
        <div className="BoardsDialog__row">
          <div className="ExcTextField ExcTextField--fullWidth">
            <div className="ExcTextField__input">
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                aria-label="Password"
                placeholder="Password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === KEYS.ENTER) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
            </div>
          </div>
          <FilledButton label="Sign in" variant="outlined" onClick={submit} />
        </div>
      </form>
    );
  }

  return (
    <div className="BoardsDialog__row">
      <p className="BoardsDialog__note BoardsDialog__status" role="status">
        {status.state === "syncing" && "Syncing…"}
        {status.state === "synced" &&
          `Synced at ${new Date(status.at).toLocaleTimeString([], {
            timeStyle: "short",
          })}`}
        {status.state === "error" && status.message}
      </p>
      <FilledButton
        label="Sync now"
        variant="outlined"
        disabled={status.state === "syncing"}
        onClick={() => {
          LocalData.flushSave();
          syncBoards();
        }}
      />
      <FilledButton
        label="Sign out"
        variant="outlined"
        color="muted"
        onClick={() => signOut().catch((error) => onError(error.message))}
      />
    </div>
  );
};

export const BoardsDialog = ({
  onOpenBoard,
  onClose,
  onError,
}: {
  onOpenBoard: (id: string) => void;
  onClose: () => void;
  onError: (message: string) => void;
}) => {
  const [boards, setBoards] = useState(getBoards);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{
    action: "rename" | "delete";
    id: string;
    name: string;
  } | null>(null);

  const syncStatus = useAtomValue(syncStatusAtom);
  useEffect(() => {
    setBoards(getBoards());
  }, [syncStatus]);

  /** runs a change to the boards, and shows the result */
  const run = async (change: () => unknown) => {
    try {
      // the active board's latest changes may not be stored yet
      LocalData.flushSave();
      await change();
    } catch (error: any) {
      if (error.name !== "AbortError") {
        console.error(error);
        onError(
          error.name === "QuotaExceededError"
            ? "Your browser's storage is full. Download a backup, then delete some boards."
            : error.message,
        );
      }
    }
    setEditing(null);
    setBoards(getBoards());
    scheduleSync();
  };

  const create = () => run(() => onOpenBoard(createBoard(newName).id));

  const remove = (id: string) =>
    run(() => {
      deleteSyncedBoard(id);
      if (id === activeBoardId) {
        onOpenBoard(sortByLatest(getBoards())[0].id);
      }
    });

  const renderBoard = (board: Board) => {
    if (editing?.id === board.id && editing.action === "rename") {
      const save = () => run(() => renameBoard(board.id, editing.name));
      return (
        <>
          <TextField
            value={editing.name}
            placeholder="Board name"
            fullWidth
            selectOnRender
            onChange={(name) => setEditing({ ...editing, name })}
            onKeyDown={(event) => {
              if (event.key === KEYS.ENTER) {
                save();
              } else if (event.key === KEYS.ESCAPE) {
                // don't close the dialog
                event.stopPropagation();
                setEditing(null);
              }
            }}
          />
          <IconButton
            type="button"
            icon={checkIcon}
            title="Save name"
            aria-label="Save name"
            onClick={save}
          />
        </>
      );
    }

    if (editing?.id === board.id) {
      return (
        <>
          <span className="BoardsDialog__confirm">
            Delete “{board.name}”{isSyncOn() && " on all your devices"}? This
            can't be undone.
          </span>
          <FilledButton
            label="Cancel"
            variant="outlined"
            color="muted"
            autoFocus
            onClick={() => setEditing(null)}
          />
          <FilledButton
            label="Delete"
            color="danger"
            onClick={() => remove(board.id)}
          />
        </>
      );
    }

    const isActive = board.id === activeBoardId;
    return (
      <>
        <button
          type="button"
          className="BoardsDialog__open"
          aria-current={isActive || undefined}
          onClick={() => (isActive ? onClose() : onOpenBoard(board.id))}
        >
          <span className="BoardsDialog__name">{board.name}</span>
          <span className="BoardsDialog__date">
            {isActive && "Open now · "}
            Edited{" "}
            {new Date(board.updatedAt).toLocaleString([], {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </span>
        </button>
        <IconButton
          type="button"
          icon={pencilIcon}
          title="Rename"
          aria-label={`Rename ${board.name}`}
          onClick={() =>
            setEditing({ action: "rename", id: board.id, name: board.name })
          }
        />
        <IconButton
          type="button"
          icon={DuplicateIcon}
          title="Duplicate"
          aria-label={`Duplicate ${board.name}`}
          onClick={() =>
            run(() =>
              createBoardFromScene(
                `${board.name} (copy)`,
                readBoardScene(board.id),
              ),
            )
          }
        />
        <IconButton
          type="button"
          icon={TrashIcon}
          title={
            boards.length === 1 ? "You can't delete your only board" : "Delete"
          }
          aria-label={`Delete ${board.name}`}
          disabled={boards.length === 1}
          onClick={() =>
            setEditing({ action: "delete", id: board.id, name: board.name })
          }
        />
      </>
    );
  };

  return (
    <Dialog
      size="small"
      title="Boards"
      onCloseRequest={onClose}
      showCloseButton
    >
      <div className="BoardsDialog">
        <div className="BoardsDialog__row">
          <TextField
            value={newName}
            placeholder="New board name"
            fullWidth
            onChange={setNewName}
            onKeyDown={(event) => {
              if (event.key === KEYS.ENTER) {
                create();
              }
            }}
          />
          <FilledButton label="Create" onClick={create} />
        </div>
        <ul className="BoardsDialog__list">
          {sortByLatest(boards).map((board) => (
            <li
              key={board.id}
              className={clsx("BoardsDialog__row", {
                "BoardsDialog__row--active": board.id === activeBoardId,
              })}
            >
              {renderBoard(board)}
            </li>
          ))}
        </ul>
        <SyncSection onError={onError} />
        <div className="BoardsDialog__row">
          <FilledButton
            label="Download all boards"
            variant="outlined"
            onClick={() =>
              run(() =>
                fileSave(createBackup(), {
                  name: `excalidraw-boards-${new Date()
                    .toISOString()
                    .slice(0, 10)}`,
                  extension: "json",
                  description: "Boards backup",
                }),
              )
            }
          />
          <FilledButton
            label="Restore backup"
            variant="outlined"
            onClick={() =>
              run(async () => {
                const file = await fileOpen({
                  description: "Boards backup",
                  extensions: ["json"],
                });
                await restoreBackup(await file.text());
              })
            }
          />
        </div>
      </div>
    </Dialog>
  );
};
