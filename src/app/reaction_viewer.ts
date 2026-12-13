// Opening a custom emoji reaction in the image viewer.
//
// A reaction chip shows a 64px thumbnail, which is too small to inspect, so the
// viewer gets the original. The thumbnail is the fallback when the original
// can't be fetched, so the row never does nothing.

import { downloadMedia } from "../ipc/media.js";
import { _resolveReactionImage } from "./actions/context.js";
import type { SavableMedia } from "./media_save.js";
import { showError } from "../ui/NotificationToast.js";

export interface ReactionImageViewer {
  show(src: string, alt?: string, media?: SavableMedia | null): void;
}

/** Whether a reaction key has an image to open: custom emoji keys are mxc:// URLs. */
export function hasReactionImage(key: string | undefined): key is string {
  return !!key && key.startsWith("mxc://");
}

export async function openReactionViewer(viewer: ReactionImageViewer, key: string): Promise<void> {
  const alt = "Custom emoji reaction";
  try {
    const dl = await downloadMedia(key);
    viewer.show(`data:${dl.mime_type};base64,${dl.data_base64}`, alt, {
      mxcUrl: key,
      mimeType: dl.mime_type,
      ...(dl.filename ? { filename: dl.filename } : {}),
    });
  } catch {
    const thumbnail = _resolveReactionImage(key);
    if (thumbnail) viewer.show(thumbnail, alt, { mxcUrl: key });
    else showError("Couldn't load the reaction image");
  }
}
