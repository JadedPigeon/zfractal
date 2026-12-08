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

/** Encode a small rendered image as a JPEG data URL. */
export function makeThumbnail(image: ImageData): string {
  const t = document.createElement('canvas');
  t.width = image.width;
  t.height = image.height;
  t.getContext('2d')!.putImageData(image, 0, 0);
  return t.toDataURL('image/jpeg', 0.8);
}
