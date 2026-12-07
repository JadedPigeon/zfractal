// Saved views, kept in this browser's localStorage. Each one stores the URL
// hash (the full state) and a small JPEG thumbnail.

export interface Bookmark {
  id: string;
  name: string;
  hash: string;
  thumb: string;
  created: number;
}

const KEY = 'zfractal.bookmarks';

export function loadBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function save(list: Bookmark[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function addBookmark(name: string, hash: string, thumb: string): Bookmark[] {
  const list = loadBookmarks();
  list.unshift({ id: crypto.randomUUID(), name, hash, thumb, created: Date.now() });
  save(list);
  return list;
}

export function removeBookmark(id: string): Bookmark[] {
  const list = loadBookmarks().filter((b) => b.id !== id);
  save(list);
  return list;
}

/** Scale a canvas down to a JPEG data URL, keeping the aspect ratio. */
export function makeThumbnail(source: HTMLCanvasElement, width = 160): string {
  const t = document.createElement('canvas');
  t.width = width;
  t.height = Math.max(1, Math.round((width * source.height) / source.width));
  t.getContext('2d')!.drawImage(source, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.8);
}
