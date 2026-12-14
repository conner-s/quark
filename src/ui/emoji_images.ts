// Images for custom emoji, whose sources are mxc:// URLs no browser can load.
//
// An element built here fills itself in: it shows the image at once when the
// app already holds it, and otherwise asks for it and sets `src` when the
// download lands. The code that renders a custom emoji therefore never has to
// start a download itself. Reaction chips used to, and a reaction arriving
// over sync took a path that didn't, which drew the mxc:// URL as the chip's
// text until the room was reopened.
//
// The source is registered once by the app layer (`setEmojiImageSource`), as
// there is one thumbnail cache for the whole app. UI code stays free of
// app/actions imports, and an unregistered source (tests, the mock build
// before bootstrap) leaves the image blank, not broken.

/** Where custom emoji images come from: the app's thumbnail cache and its
 *  deduplicating downloader. */
export interface EmojiImageSource {
  /** A displayable URL for `mxc` if the app already has one. */
  cached(mxc: string): string | undefined;
  /** Fetch a displayable URL for `mxc`, or null if it can't be had. */
  resolve(mxc: string): Promise<string | null>;
}

let source: EmojiImageSource | null = null;

export function setEmojiImageSource(next: EmojiImageSource | null): void {
  source = next;
}

/** Whether a reaction key is a custom emoji, which is keyed by its mxc:// URL. */
export function isCustomEmojiKey(key: string): boolean {
  return key.startsWith("mxc://");
}

/**
 * An `<img>` for the custom emoji at `mxc`. Until its image arrives it has no
 * `src`, which the stylesheet draws as an empty box the emoji's size. Its alt
 * text is empty: the mxc:// URL means nothing to a reader, so the element
 * around it carries the accessible name.
 */
export function buildEmojiImage(mxc: string, className: string): HTMLImageElement {
  const img = document.createElement("img");
  img.className = className;
  img.alt = "";
  const ready = source?.cached(mxc);
  if (ready) {
    img.src = ready;
  } else if (source) {
    // A re-render may detach this image before the download lands. Setting
    // `src` on it then is harmless, and its replacement shares the download.
    void source.resolve(mxc).then((url) => {
      if (url) img.src = url;
    });
  }
  return img;
}
