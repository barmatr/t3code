import type { EnvironmentThreadShell } from "./state/models.ts";

const AGENT = /agent/i;
// \p{Emoji} also matches plain digits. Of the pictographs, ©, ®, ™ and the arrows ↔ to ↪ are
// ordinary text until a variation selector asks for their emoji form.
const EMOJI =
  /(?![\u00A9\u00AE\u2122\u2194-\u21AA](?!\uFE0F))\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;

/** T4: open threads titled with "agent" and an emoji stay listed under every age filter. */
export function ignoresThreadAge(
  thread: Pick<EnvironmentThreadShell, "title" | "settledOverride">,
): boolean {
  return (
    thread.settledOverride !== "settled" && AGENT.test(thread.title) && EMOJI.test(thread.title)
  );
}
