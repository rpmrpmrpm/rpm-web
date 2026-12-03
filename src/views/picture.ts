// Puts a picture on an <img> and changes it with no blank frame: <img use:picture={address} alt="" />.
//
// When the address changes from one picture to another, a copy of the <img> that still shows the old picture is put
// over it. The copy fades out once the new picture is decoded, so no frame shows what is behind the two. The copy has
// the same classes as the <img>, so the same styles apply, and it is placed on the <img>'s own box. Put the <img> in an
// element that is positioned (relative or absolute), so the copy is placed and clipped as the <img> is.
//
// Only the newest change fades. A change that arrives while an older copy is still fading leaves that copy where it
// is, and the older copy goes when its own fade ends.

import type { Action } from 'svelte/action';

// How long the old picture takes to fade out. The desktop uses the same time.
export const FADE_MS = 420;

export const picture: Action<HTMLImageElement, string | null | undefined> = (img, address) => {
  let shown = address ?? null;
  let change = 0;
  const leaving = new Set<HTMLImageElement>();
  if (shown) img.src = shown;

  return {
    update(next) {
      const wanted = next ?? null;
      if (wanted === shown) return;
      const had = shown && img.complete && img.naturalWidth > 0;
      shown = wanted;
      const mine = ++change;
      if (!had) {
        if (wanted) img.src = wanted;
        else img.removeAttribute('src');
        return;
      }

      const copy = copyOver(img);
      leaving.add(copy);
      if (wanted) img.src = wanted;
      else img.removeAttribute('src');
      const decoded = wanted ? img.decode().catch(() => {}) : Promise.resolve();
      void decoded.then(() => {
        // A newer change already put its own copy over this one. This copy goes at once, under it.
        const duration = mine === change ? FADE_MS : 0;
        const from = getComputedStyle(copy).opacity;
        const fade = copy.animate([{ opacity: from }, { opacity: 0 }], { duration, easing: 'ease', fill: 'forwards' });
        void fade.finished.catch(() => {}).then(() => {
          copy.remove();
          leaving.delete(copy);
        });
      });
    },
    destroy() {
      for (const copy of leaving) copy.remove();
      leaving.clear();
    },
  };
};

// A copy of the <img> as it is now, placed on its box, after it in the page so that it is drawn over it.
function copyOver(img: HTMLImageElement): HTMLImageElement {
  const copy = img.cloneNode() as HTMLImageElement;
  copy.removeAttribute('id');
  copy.alt = '';
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, {
    position: 'absolute',
    left: `${img.offsetLeft}px`,
    top: `${img.offsetTop}px`,
    right: 'auto',
    bottom: 'auto',
    width: `${img.offsetWidth}px`,
    height: `${img.offsetHeight}px`,
    margin: '0',
    pointerEvents: 'none',
  });
  img.after(copy);
  return copy;
}
