// Opening the emoji picker, from any of its three contexts.
//
// The compose box, reactions and choosing a sticker pack's icon open the same
// EmojiPicker instance, fed from the same custom-emoji loader. Their contexts
// below are the whole of what differs between them, and emoji_picker.test.ts
// holds them to it:
//
//   - what a pick does: insert at the caret, send an `m.annotation`, or set
//     the icon;
//   - the tabs: stickers for compose and icons, GIFs for compose, symbols for
//     icons;
//   - free text: reactions only (a reaction key may be any string);
//   - placement: beside the message vs docked above the compose bar.

import { AppState } from "../state.js";
import { getPackIcons, setPackIcon } from "../../ipc/index.js";
import { parsePackIcons, type PackIcon, type PackIcons } from "../pack_icons.js";
import type { EmojiPicker, EmojiPickerContext, StickerPack } from "../../ui/EmojiPicker.js";
import { showError } from "../../ui/NotificationToast.js";
import { composeInsertion, reactionKey } from "../../ui/emoji_catalog.js";
import { getComponents } from "./context.js";
import { loadCustomEmoji } from "./custom_emoji.js";
import { openGifPicker, sendPickedSticker } from "./gif.js";
import { sendReaction } from "./reactions.js";

/** Bumped per opening, so a slow load for an earlier room cannot land late. */
let _feed = 0;

/** The icons given to sticker packs, as last read or set. */
let _packIcons: PackIcons = new Map();
/**
 * Icons being saved, and a count bumped as each save starts and ends: a read
 * that overlaps one may have been answered from before it, and would undo the
 * new icon on screen.
 */
let _iconSaves = 0;
let _iconEdits = 0;

/**
 * Give the picker the current room's custom emoji and stickers: the cached
 * packs before it opens, so they never pop in on a repeat open, then the fresh
 * ones.
 */
function feedPacks(picker: EmojiPicker): void {
  const feed = ++_feed;
  picker.setStickerStatus("Loading stickers…");
  void loadCustomEmoji(AppState.get("currentRoomId"), {
    onPacks: (packs) => {
      if (feed === _feed) picker.setCustomPacks(packs);
    },
    onImage: (url, imageUrl) => picker.setCustomImage(url, imageUrl),
    onStickers: (packs) => {
      if (feed === _feed) picker.setStickerPacks(packs);
    },
    onError: (message) => {
      if (feed === _feed) picker.setStickerStatus(`Couldn't load stickers: ${message}`);
    },
  });
}

/** Give the sticker tab the icons of its packs: those last seen, then the account's. */
function feedPackIcons(picker: EmojiPicker): void {
  picker.setPackIcons(_packIcons);
  const edits = _iconEdits;
  void getPackIcons()
    .then((content) => {
      if (_iconSaves > 0 || edits !== _iconEdits) return;
      _packIcons = parsePackIcons(content);
      picker.setPackIcons(_packIcons);
    })
    .catch(() => { /* the packs' own pictures stand in */ });
}

/** The compose box's context: inserts at the caret; offers stickers and GIFs. */
export function composeContext(initialTab: "emoji" | "sticker" = "emoji", initialPack?: string): EmojiPickerContext {
  const { input } = getComponents();
  return {
    label: "Emoji picker",
    onEmoji: (entry) => {
      input.insertText(composeInsertion(entry));
      input.focus();
    },
    media: {
      initialTab,
      initialPack,
      onSticker: (sticker) => void sendPickedSticker(sticker),
      onGif: () => openGifPicker(),
      onPackIcon: (pack) => openPackIconPicker(pack),
    },
  };
}

/** A reaction's context: reacts to `eventId`; free text allowed; by the message. */
export function reactionContext(eventId: string): EmojiPickerContext {
  const { timeline, threadView } = getComponents();
  // A message of the open thread is anchored to its row in the panel, which
  // covers the room. The root is in both: anchored to the room's row, hidden
  // behind the panel's header, the picker opened away from either.
  const anchor =
    (threadView?.hasMessage(eventId) ? threadView.getMessageEl(eventId) : null) ??
    timeline.getMessageElementById(eventId) ??
    null;
  return {
    label: "Add reaction",
    anchor,
    onEmoji: (entry) => void sendReaction(eventId, reactionKey(entry)),
    text: { label: "react with", onText: (text) => void sendReaction(eventId, text) },
  };
}

/** A sticker pack's icon: an emoji, a custom emoji, a sticker or a symbol. */
export function packIconContext(pack: StickerPack): EmojiPickerContext {
  const choose = (icon: PackIcon | null): void => void choosePackIcon(pack.id, icon);
  return {
    label: `Icon for ${pack.name}`,
    onEmoji: (entry) =>
      choose(entry.glyph ? { kind: "emoji", glyph: entry.glyph } : { kind: "image", url: entry.url ?? "" }),
    media: { onSticker: (sticker) => choose({ kind: "image", url: sticker.url }) },
    symbols: { onSymbol: (name) => choose({ kind: "symbol", name }), onReset: () => choose(null) },
  };
}

/** Set a pack's icon (null: its own picture), and go back to its stickers. */
async function choosePackIcon(packId: string, icon: PackIcon | null): Promise<void> {
  const before = _packIcons;
  const next = new Map(before);
  if (icon) next.set(packId, icon);
  else next.delete(packId);
  _packIcons = next;
  const edit = ++_iconEdits;
  _iconSaves++;
  openEmojiPicker("sticker", packId);
  try {
    await setPackIcon(packId, icon);
  } catch (err) {
    showError(`Couldn't save the icon: ${err instanceof Error ? err.message : String(err)}`);
    if (edit !== _iconEdits) return;
    _packIcons = before;
    getComponents().emojiPicker.setPackIcons(before);
  } finally {
    _iconSaves--;
    _iconEdits++;
  }
}

/** Open the emoji picker for the compose box (Ctrl-e, `:emoji`, its button). */
export function openEmojiPicker(initialTab: "emoji" | "sticker" = "emoji", initialPack?: string): void {
  const { emojiPicker } = getComponents();
  feedPacks(emojiPicker);
  feedPackIcons(emojiPicker);
  emojiPicker.open(composeContext(initialTab, initialPack));
}

/** Open the emoji picker to choose a sticker pack's icon. */
export function openPackIconPicker(pack: StickerPack): void {
  const { emojiPicker } = getComponents();
  feedPacks(emojiPicker);
  feedPackIcons(emojiPicker);
  emojiPicker.open(packIconContext(pack));
}

/** Open the emoji picker on its sticker tab (`:stickers`). */
export function openStickerPicker(): void {
  openEmojiPicker("sticker");
}

/** Open the emoji picker to react to a message (`e`, the React action). */
export function openReactionPicker(eventId: string): void {
  const { emojiPicker } = getComponents();
  feedPacks(emojiPicker);
  emojiPicker.open(reactionContext(eventId));
}
