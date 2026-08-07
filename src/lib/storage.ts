import type { Doc, ProjectMeta, SavedProject } from "../types";

/**
 * Browser-side persistence.
 *
 * IndexedDB rather than localStorage because a project carries a full-resolution
 * photo and an embedded font file, which blow past the ~5 MB localStorage ceiling
 * immediately. Nothing leaves the machine.
 */

const DB_NAME = "carveout";
const DB_VERSION = 1;
const STORE = "projects";
const LAST_OPENED = "carveout.lastOpened";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Could not open the project database"));
  });
  return dbPromise;
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () =>
          reject(req.error ?? new Error("Project database request failed"));
      }),
  );
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return `p_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await tx<SavedProject[]>("readonly", (s) => s.getAll());
  return all
    .map(({ id, name, createdAt, updatedAt, thumbnail }) => ({
      id,
      name,
      createdAt,
      updatedAt,
      thumbnail,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveProject(project: SavedProject): Promise<void> {
  await tx("readwrite", (s) => s.put(project));
  try {
    localStorage.setItem(LAST_OPENED, project.id);
  } catch {
    // Private-browsing modes can refuse localStorage; the project itself is safe.
  }
}

export async function loadProject(
  id: string,
): Promise<SavedProject | undefined> {
  return tx<SavedProject | undefined>("readonly", (s) => s.get(id));
}

export async function deleteProject(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id));
  try {
    if (localStorage.getItem(LAST_OPENED) === id)
      localStorage.removeItem(LAST_OPENED);
  } catch {
    /* ignore */
  }
}

export function lastOpenedId(): string | null {
  try {
    return localStorage.getItem(LAST_OPENED);
  } catch {
    return null;
  }
}

export function rememberOpened(id: string): void {
  try {
    localStorage.setItem(LAST_OPENED, id);
  } catch {
    /* ignore */
  }
}

/* ---------------------------------------------------------------------------
 * Import / export. One JSON file carrying the photo and any embedded font, so a
 * project moves between machines without dragging assets along beside it.
 * ------------------------------------------------------------------------- */

export interface ProjectFile {
  format: "carveout-project";
  version: number;
  exportedAt: string;
  name: string;
  doc: Doc;
}

export function toProjectFile(name: string, doc: Doc): ProjectFile {
  return {
    format: "carveout-project",
    version: doc.version,
    exportedAt: new Date().toISOString(),
    name,
    doc,
  };
}

export function parseProjectFile(text: string): ProjectFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const file = parsed as Partial<ProjectFile>;
  if (file?.format !== "carveout-project" || !file.doc) {
    throw new Error("That does not look like a CarveOut project file.");
  }
  return file as ProjectFile;
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before dropping the object URL.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(
  filename: string,
  text: string,
  type: string,
): void {
  downloadBlob(filename, new Blob([text], { type }));
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "carving-template"
  );
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
