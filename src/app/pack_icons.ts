// The icon the user gave a sticker pack in the picker's sidebar: an emoji, an
// image (a sticker or custom emoji) or one of Quark's symbols. Kept in account
// data (`tel.quark.pack_icons`), so it is the user's own, works for packs they
// can't edit, and follows them across devices. Pure; the backend changes one
// pack's entry at a time and leaves the rest as they are.

export type PackIcon =
  | { kind: "emoji"; glyph: string }
  | { kind: "image"; url: string }
  | { kind: "symbol"; name: string };

export type PackIcons = ReadonlyMap<string, PackIcon>;

function parseIcon(value: unknown): PackIcon | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.kind === "emoji" && typeof v.glyph === "string" && v.glyph) return { kind: "emoji", glyph: v.glyph };
  if (v.kind === "image" && typeof v.url === "string" && /^(mxc:\/\/|data:image\/)/.test(v.url)) return { kind: "image", url: v.url };
  if (v.kind === "symbol" && typeof v.name === "string" && v.name) return { kind: "symbol", name: v.name };
  return null;
}

/** Read the event's content, skipping what this build doesn't know. */
export function parsePackIcons(content: unknown): PackIcons {
  const icons = new Map<string, PackIcon>();
  const raw = (content as { icons?: unknown } | null)?.icons;
  if (typeof raw !== "object" || raw === null) return icons;
  for (const [packId, value] of Object.entries(raw)) {
    const icon = parseIcon(value);
    if (icon) icons.set(packId, icon);
  }
  return icons;
}
