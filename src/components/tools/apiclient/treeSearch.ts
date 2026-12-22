// Sidebar search: a request matches on its name, URL or method. `q` arrives
// already trimmed and lower-cased (once per keystroke, by the Sidebar).

import type { ApiRequest, Collection, TreeItem } from './types';

/** The folder a request or folder sits in directly; undefined at the collection's root. */
export function parentFolderId(collections: Collection[], id: string): string | undefined {
  const find = (items: TreeItem[], folder?: string): { folder?: string } | null => {
    for (const item of items) {
      if (item.id === id) return { folder };
      const hit = item.type === 'folder' ? find(item.items, item.id) : null;
      if (hit) return hit;
    }
    return null;
  };
  for (const c of collections) {
    const hit = find(c.items);
    if (hit) return hit.folder;
  }
  return undefined;
}

export function requestMatches(r: Pick<ApiRequest, 'name' | 'url' | 'method'>, q: string): boolean {
  if (!q) return true;
  return r.name.toLowerCase().includes(q)
    || r.url.toLowerCase().includes(q)
    || r.method.toLowerCase() === q;
}

export function itemMatches(item: TreeItem, q: string): boolean {
  if (item.type === 'request') return requestMatches(item, q);
  return item.name.toLowerCase().includes(q) || item.items.some((c) => itemMatches(c, q));
}

export function collectionMatches(c: Collection, q: string): boolean {
  return c.name.toLowerCase().includes(q) || c.items.some((i) => itemMatches(i, q));
}
