import { afterEach, describe, it, expect, vi } from "vitest";
import { createReactionBar, reactionKeyAt, updateReactionBar, type ReactionGroup } from "./Reactions.js";
import { setEmojiImageSource } from "./emoji_images.js";

describe("Reactions", () => {
  describe("createReactionBar", () => {
    it("creates a reaction bar element with role group", () => {
      const bar = createReactionBar([]);

      expect(bar.className).toBe("reaction-bar");
      expect(bar.getAttribute("role")).toBe("group");
    });

    it("creates reaction chips with emoji and count", () => {
      const reactions: ReactionGroup[] = [
        { key: "👍", count: 5, own: false },
        { key: "❤️", count: 2, own: false },
      ];

      const bar = createReactionBar(reactions);
      const chips = bar.querySelectorAll<HTMLButtonElement>(".reaction");

      expect(chips).toHaveLength(2);

      const emoji1 = chips[0].querySelector(".reaction__emoji");
      expect(emoji1?.textContent).toBe("👍");

      const count1 = chips[0].querySelector(".reaction__count");
      expect(count1?.textContent).toBe("5");

      const count2 = chips[1].querySelector(".reaction__count");
      expect(count2?.textContent).toBe("2");
    });

    it("own reactions get reaction--own class", () => {
      const reactions: ReactionGroup[] = [
        { key: "👍", count: 1, own: true },
        { key: "❤️", count: 1, own: false },
      ];

      const bar = createReactionBar(reactions);
      const chips = bar.querySelectorAll<HTMLButtonElement>(".reaction");

      expect(chips[0].classList.contains("reaction--own")).toBe(true);
      expect(chips[1].classList.contains("reaction--own")).toBe(false);
    });

    it("own reactions have aria-pressed set to true", () => {
      const bar = createReactionBar([{ key: "👍", count: 1, own: true }]);
      const chip = bar.querySelector<HTMLButtonElement>(".reaction");

      expect(chip?.getAttribute("aria-pressed")).toBe("true");
    });

    it("non-own reactions have aria-pressed set to false", () => {
      const bar = createReactionBar([{ key: "👍", count: 1, own: false }]);
      const chip = bar.querySelector<HTMLButtonElement>(".reaction");

      expect(chip?.getAttribute("aria-pressed")).toBe("false");
    });

    it("unicode emoji reactions use span tags", () => {
      const bar = createReactionBar([{ key: "🎉", count: 1, own: false }]);
      const emojiEl = bar.querySelector(".reaction__emoji");

      expect(emojiEl?.tagName.toLowerCase()).toBe("span");
      expect(emojiEl?.textContent).toBe("🎉");
    });

    it("creates an empty bar when passed an empty array", () => {
      const bar = createReactionBar([]);
      expect(bar.children).toHaveLength(0);
    });

    it("sets aria-label on chips with singular person count", () => {
      const bar = createReactionBar([{ key: "👍", count: 1, own: false }]);
      const chip = bar.querySelector(".reaction");

      expect(chip?.getAttribute("aria-label")).toContain("1 person");
    });

    it("sets aria-label on chips with plural people count", () => {
      const bar = createReactionBar([{ key: "👍", count: 5, own: false }]);
      const chip = bar.querySelector(".reaction");

      expect(chip?.getAttribute("aria-label")).toContain("5 people");
    });

    it("announces hover with the reaction, bubbling so the timeline can show who reacted", () => {
      const reaction: ReactionGroup = { key: "👍", count: 2, own: false, senders: ["@a:x", "@b:x"] };
      const bar = createReactionBar([reaction]);
      const onHover = vi.fn();
      const onUnhover = vi.fn();
      bar.addEventListener("quark:reaction-hover", onHover);
      bar.addEventListener("quark:reaction-unhover", onUnhover);

      const chip = bar.querySelector<HTMLElement>(".reaction")!;
      chip.dispatchEvent(new MouseEvent("mouseenter"));
      expect(onHover).toHaveBeenCalledTimes(1);
      expect((onHover.mock.calls[0][0] as CustomEvent).detail).toEqual({ reaction });

      chip.dispatchEvent(new MouseEvent("mouseleave"));
      expect(onUnhover).toHaveBeenCalledTimes(1);
    });

    it("gives custom emoji no native title, which would cover the hover card", () => {
      setEmojiImageSource({ cached: () => "data:image/png;base64,AA==", resolve: () => Promise.resolve(null) });
      const bar = createReactionBar([{ key: "mxc://x/blob", count: 1, own: false }]);
      expect(bar.querySelector("img")?.hasAttribute("title")).toBe(false);
      setEmojiImageSource(null);
    });
  });

  describe("custom emoji chips", () => {
    afterEach(() => setEmojiImageSource(null));

    it("shows a cached image at once", () => {
      setEmojiImageSource({ cached: () => "data:image/png;base64,AA==", resolve: vi.fn() });
      const bar = createReactionBar([{ key: "mxc://x/blob", count: 3, own: false }]);
      const img = bar.querySelector<HTMLImageElement>(".reaction__emoji");

      expect(img?.tagName.toLowerCase()).toBe("img");
      expect(img?.getAttribute("src")).toBe("data:image/png;base64,AA==");
    });

    // The bug: a reaction arriving over sync rendered before anything had
    // downloaded its image, and the chip drew its key, the mxc:// URL, as text.
    it("fetches an uncached image itself and fills it in when it lands", async () => {
      let land!: (url: string) => void;
      const resolve = vi.fn(() => new Promise<string | null>((r) => { land = r; }));
      setEmojiImageSource({ cached: () => undefined, resolve });

      const bar = createReactionBar([{ key: "mxc://x/blob", count: 1, own: false }]);
      const img = bar.querySelector<HTMLImageElement>(".reaction__emoji")!;
      expect(resolve).toHaveBeenCalledWith("mxc://x/blob");
      expect(img.hasAttribute("src")).toBe(false);

      land("data:image/png;base64,BB==");
      await Promise.resolve();
      expect(img.getAttribute("src")).toBe("data:image/png;base64,BB==");
    });

    it("never shows the mxc:// URL, loaded or not", () => {
      for (const cached of [() => "data:image/png;base64,AA==", () => undefined]) {
        setEmojiImageSource({ cached, resolve: () => Promise.resolve(null) });
        const bar = createReactionBar([{ key: "mxc://x/blob", count: 2, own: true }]);
        const chip = bar.querySelector<HTMLElement>(".reaction")!;
        expect(chip.textContent).not.toContain("mxc://");
        expect(chip.querySelector("img")?.alt).toBe("");
        expect(chip.getAttribute("aria-label")).toBe("custom emoji reaction, 2 people, reacted by you");
      }
    });

    it("draws a blank image when no source is registered", () => {
      const bar = createReactionBar([{ key: "mxc://x/blob", count: 1, own: false }]);
      const chip = bar.querySelector<HTMLElement>(".reaction")!;
      expect(chip.querySelector("img")?.hasAttribute("src")).toBe(false);
      expect(chip.textContent).toBe("1");
    });
  });

  describe("updateReactionBar", () => {
    it("replaces all reactions in an existing bar", () => {
      const bar = createReactionBar([{ key: "👍", count: 1, own: false }]);

      updateReactionBar(bar, [
        { key: "❤️", count: 2, own: false },
        { key: "😂", count: 4, own: true },
      ]);

      const chips = bar.querySelectorAll(".reaction");
      expect(chips).toHaveLength(2);

      const emoji = Array.from(chips).map((c) =>
        c.querySelector(".reaction__emoji")?.textContent
      );
      expect(emoji).toEqual(["❤️", "😂"]);
    });

    it("clears all reactions when passed empty array", () => {
      const bar = createReactionBar([{ key: "👍", count: 1, own: false }]);
      updateReactionBar(bar, []);

      expect(bar.children).toHaveLength(0);
    });
  });

  describe("reactionKeyAt", () => {
    it("finds the key of the chip a target sits in", () => {
      const bar = createReactionBar([
        { key: "👍", count: 1, own: false },
        { key: "mxc://example.org/blob", count: 2, own: false },
      ]);
      const img = bar.querySelector<HTMLImageElement>("img.reaction__emoji")!;
      expect(reactionKeyAt(img)).toBe("mxc://example.org/blob");
      expect(reactionKeyAt(bar.querySelectorAll(".reaction__count")[0])).toBe("👍");
    });

    it("is undefined outside a chip", () => {
      expect(reactionKeyAt(createReactionBar([]))).toBeUndefined();
    });
  });
});
