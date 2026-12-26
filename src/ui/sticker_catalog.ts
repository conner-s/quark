// The stickers a room can use, by pack, and searching them. Pure.

import type { EmojiPack, PackImageInfo } from "../ipc/types.js";

export interface StickerEntry {
  id: string;
  /** Display name / shortcode */
  name: string;
  /** mxc:// URL of the sticker image */
  url: string;
  /** Pack this sticker belongs to */
  packName?: string;
  /** The image's size and type, sent along with it */
  info?: PackImageInfo;
}

export interface StickerPack {
  id: string;
  name: string;
  /** The pack's own icon (`avatar_url`), if it has one. */
  iconUrl?: string;
  stickers: StickerEntry[];
}

/** The packs of `raw` that hold stickers, in the order they came. */
export function toStickerPacks(raw: readonly EmojiPack[]): StickerPack[] {
  const packs: StickerPack[] = [];
  for (const pack of raw) {
    const name = pack.display_name ?? pack.pack_id;
    const stickers = pack.emojis
      .filter((e) => e.usage.includes("sticker"))
      .map((e) => ({
        id: `${pack.pack_id}::${e.shortcode}`,
        name: e.body ?? e.shortcode,
        url: e.url,
        packName: name,
        info: e.info ?? undefined,
      }));
    if (stickers.length > 0) packs.push({ id: pack.pack_id, name, iconUrl: pack.avatar_url ?? undefined, stickers });
  }
  return packs;
}

/** Whether two loads list the same thing, so the grid needn't be redrawn. */
export function samePacks(a: readonly StickerPack[], b: readonly StickerPack[]): boolean {
  return a.length === b.length && a.every((p, i) => {
    const q = b[i];
    return p.id === q.id && p.name === q.name && p.iconUrl === q.iconUrl && p.stickers.length === q.stickers.length &&
      p.stickers.every((s, j) => {
        const t = q.stickers[j];
        return s.id === t.id && s.name === t.name && s.url === t.url;
      });
  });
}

/**
 * Searches one set of packs. What a sticker is matched against is lower-cased
 * once here, not for every sticker on every keystroke.
 */
export class StickerSearch {
  private readonly _index: Array<{ pack: StickerPack; name: string; text: string[] }>;

  constructor(packs: readonly StickerPack[]) {
    this._index = packs.map((pack) => ({
      pack,
      name: pack.name.toLowerCase(),
      // The name may be a description; the shortcode is after the pack ID.
      text: pack.stickers.map((s) => `${s.name}\n${s.id.slice(pack.id.length + 2)}`.toLowerCase()),
    }));
  }

  /** The packs with only what matches: every sticker of a pack whose name does. */
  find(query: string): StickerPack[] {
    const q = query.toLowerCase().trim();
    const out: StickerPack[] = [];
    for (const { pack, name, text } of this._index) {
      const stickers = name.includes(q) ? pack.stickers : pack.stickers.filter((_, i) => text[i].includes(q));
      if (stickers.length > 0) out.push({ ...pack, stickers });
    }
    return out;
  }
}
