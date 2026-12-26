// Which stream gets the room: large in the call, and hovering while you read
// another room.

export interface Watchable {
  id: string;
  /** Whether there is a picture to see: a camera or a screen that is on. */
  picture: boolean;
  screen: boolean;
}

/** The stream to show large in the call, or null for everyone the same size. */
export function spotlight(streams: Watchable[], pinned: string | null): string | null {
  if (streams.some((s) => s.id === pinned)) return pinned;
  return streams.find((s) => s.picture && s.screen)?.id ?? null;
}

/**
 * The stream to hover, or null for none. What you pinned, else a screen, else
 * what is hovering already: people talking in turn shouldn't make it flicker.
 */
export function hovering(
  streams: Watchable[],
  now: { pinned: string | null; current: string | null; hidden: ReadonlySet<string> },
): string | null {
  const shown = streams.filter((s) => s.picture && !now.hidden.has(s.id));
  const pick =
    shown.find((s) => s.id === now.pinned) ??
    shown.find((s) => s.screen && s.id === now.current) ??
    shown.find((s) => s.screen) ??
    shown.find((s) => s.id === now.current) ??
    shown[0];
  return pick?.id ?? null;
}

/** The one after `current` among those with a picture. After the last, or without one: null. */
export function nextStream(streams: Watchable[], current: string | null): string | null {
  const shown = streams.filter((s) => s.picture);
  return shown[shown.findIndex((s) => s.id === current) + 1]?.id ?? null;
}
