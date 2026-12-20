// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Local-first notes used by the pet menu.
 *
 * The store deliberately keeps only bounded plain text. A temporary key is
 * written before the live key so a failed localStorage write never destroys
 * the previous snapshot. No network or native file permission is involved.
 */

export const QUICK_NOTES_KEY = "vibepaw.quickNotes.v1";
export const QUICK_NOTES_TEMP_KEY = `${QUICK_NOTES_KEY}.tmp`;
export const MAX_QUICK_NOTES = 200;
export const MAX_NOTE_TITLE = 120;
export const MAX_NOTE_BODY = 8_000;

function text(value, max) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function finiteTime(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

export function normalizeQuickNote(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  const body = text(raw.body, MAX_NOTE_BODY);
  const title = text(raw.title, MAX_NOTE_TITLE);
  if (!body && !title) return null;
  const createdAt = finiteTime(raw.createdAt, now);
  return {
    id: text(raw.id, 80) || `note-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    body,
    createdAt,
    updatedAt: finiteTime(raw.updatedAt, createdAt),
  };
}

function sortNotes(notes) {
  return notes
    .slice(0, MAX_QUICK_NOTES)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export function readQuickNotes(storage, now = Date.now()) {
  if (!storage || typeof storage.getItem !== "function") return [];
  let raw;
  try {
    raw = storage.getItem(QUICK_NOTES_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : parsed?.notes;
    if (!Array.isArray(items)) return [];
    const seen = new Set();
    return sortNotes(
      items
        .map((item) => normalizeQuickNote(item, now))
        .filter((item) => item && !seen.has(item.id) && seen.add(item.id)),
    );
  } catch {
    return [];
  }
}

export function writeQuickNotes(storage, notes) {
  if (!storage || typeof storage.setItem !== "function") return false;
  const clean = sortNotes(
    (Array.isArray(notes) ? notes : [])
      .map((item) => normalizeQuickNote(item))
      .filter(Boolean),
  );
  const serialized = JSON.stringify({ version: 1, notes: clean });
  if (serialized.length > 512 * 1024) return false;
  try {
    storage.setItem(QUICK_NOTES_TEMP_KEY, serialized);
    storage.setItem(QUICK_NOTES_KEY, serialized);
    storage.removeItem?.(QUICK_NOTES_TEMP_KEY);
    return true;
  } catch {
    try { storage.removeItem?.(QUICK_NOTES_TEMP_KEY); } catch {}
    return false;
  }
}

export function createQuickNotesStore(storage, { now = () => Date.now(), id = () => `note-${now()}-${Math.random().toString(36).slice(2, 8)}` } = {}) {
  let notes = readQuickNotes(storage, now());

  const persist = () => writeQuickNotes(storage, notes);
  const list = () => notes.map((item) => ({ ...item }));
  const get = (noteId) => notes.find((item) => item.id === noteId) || null;

  return {
    list,
    get,
    upsert(input = {}) {
      const stamp = now();
      const existing = input.id ? get(input.id) : null;
      const next = normalizeQuickNote(
        {
          ...(existing || {}),
          ...input,
          id: existing?.id || input.id || id(),
          createdAt: existing?.createdAt || input.createdAt || stamp,
          updatedAt: stamp,
        },
        stamp,
      );
      if (!next) return null;
      const previous = notes;
      notes = sortNotes([next, ...notes.filter((item) => item.id !== next.id)]);
      if (!persist()) {
        notes = previous;
        return null;
      }
      return { ...next };
    },
    remove(noteId) {
      const before = notes.length;
      const previous = notes;
      notes = notes.filter((item) => item.id !== noteId);
      if (notes.length === before) return false;
      if (!persist()) {
        notes = previous;
        return false;
      }
      return true;
    },
    clear() {
      const previous = notes;
      notes = [];
      if (!persist()) {
        notes = previous;
        return false;
      }
      return true;
    },
    reload() {
      notes = readQuickNotes(storage, now());
      return list();
    },
  };
}
