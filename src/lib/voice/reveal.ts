/** Only field tags owned by the active application form can be highlighted. No focus or keyboard theft. */
export function revealVoiceFields(keys: string[]) {
  const main = document.getElementById("main-content");
  if (!main || main.inert) return;
  const fields = Array.from(main.querySelectorAll<HTMLElement>("[data-voice-field]"));
  const changed = keys
    .map((key) => fields.find((el) => el.dataset.voiceField === key && el.getClientRects().length))
    .filter((el): el is HTMLElement => !!el);
  const motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const el of changed)
    if (motion)
      el.animate?.([{ boxShadow: "0 0 0 2px #e6bb73" }, { boxShadow: "0 0 0 4px #e6bb7300" }], {
        duration: 1400,
      });
  const anchor = changed[0];
  if (!anchor) return;
  const bounds = anchor.getBoundingClientRect();
  const pan = window.visualViewport?.offsetTop ?? 0;
  const barBottom =
    document.querySelector('.gervis-panel:not([data-detached="true"])')?.getBoundingClientRect()
      .bottom ?? pan;
  const bottom = pan + (window.visualViewport?.height ?? innerHeight);
  if (bounds.top < barBottom + 76 || bounds.bottom > bottom - 95)
    anchor.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: motion ? "smooth" : "instant",
    });
}
