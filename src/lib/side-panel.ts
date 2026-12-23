// Kartu samping (rincian, daftar hari, menu pengaturan) yang bergulir sendiri:
// menggulir di atasnya tidak pernah ikut menggulir daftar di sebelahnya.

/**
 * Pasang sebagai `ref`. Elemennya harus `position: sticky`; di layar sempit yang membuatnya `static`, fungsi ini diam.
 * Tinggi yang tersedia ditulis ke `--side-h`, supaya ujung bawah kartu selalu terlihat walau halaman belum digulir.
 */
export function sidePanel(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return undefined;
  const main = el.closest<HTMLElement>('.kbi-main');

  const fit = () => {
    const css = getComputedStyle(el);
    if (css.position !== 'sticky') { el.style.removeProperty('--side-h'); return; }
    let ceiling = 0, bottom = window.innerHeight - 16;
    if (main) {
      const m = main.getBoundingClientRect(), pad = getComputedStyle(main);
      ceiling = m.top + parseFloat(pad.paddingTop);
      bottom = m.bottom - parseFloat(pad.paddingBottom);
    }
    const highest = ceiling + (parseFloat(css.top) || 0); // tempat kartu menempel saat halaman digulir
    const top = Math.max(highest, el.getBoundingClientRect().top);
    el.style.setProperty('--side-h', `${Math.max(240, Math.floor(bottom - top))}px`);
  };

  // overscroll-behavior saja tidak cukup: kartu yang isinya muat tidak punya guliran, jadi rodanya tembus ke halaman
  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || getComputedStyle(el).position !== 'sticky') return;
    for (let n = e.target as Element | null; n; n = n.parentElement) {
      const room = e.deltaY < 0 ? n.scrollTop : n.scrollHeight - n.clientHeight - n.scrollTop;
      if (room >= 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
      if (n === el) break;
    }
    e.preventDefault();
  };

  fit();
  const ro = new ResizeObserver(fit);
  if (el.parentElement) ro.observe(el.parentElement);
  if (main?.firstElementChild) ro.observe(main.firstElementChild);
  const scroller: HTMLElement | Window = main || window;
  scroller.addEventListener('scroll', fit, { passive: true });
  window.addEventListener('resize', fit);
  el.addEventListener('wheel', wheel, { passive: false });
  return () => {
    ro.disconnect();
    scroller.removeEventListener('scroll', fit);
    window.removeEventListener('resize', fit);
    el.removeEventListener('wheel', wheel);
  };
}

/** Menu titik tiga dibuka ke atas? Di dalam kartu samping batasnya tepi kartu, bukan tepi layar. */
export function menuGoesUp(menu: HTMLElement): boolean {
  const r = menu.getBoundingClientRect(), side = menu.closest('.kbi-sd-panel')?.getBoundingClientRect();
  if (r.bottom <= Math.min(window.innerHeight, side ? side.bottom : Infinity)) return false;
  const anchor = menu.parentElement!.getBoundingClientRect();
  return !side || anchor.top - r.height - 6 >= side.top;
}
