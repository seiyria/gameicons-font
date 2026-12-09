import {
  afterNextRender,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  type Signal,
  signal,
} from '@angular/core';

import { type GridView, gridWindow } from './grid-window';

// a pitch too large renders too few rows for one frame, never too many
const NO_VIEW: GridView = { cols: 1, pitch: 1000, top: 0, height: 0 };

function readView(grid: HTMLElement, main: HTMLElement, pitch: number) {
  const style = getComputedStyle(grid);
  const tile = grid.querySelector<HTMLElement>(':scope > .group');
  return {
    // the browser has already resolved auto-fill into one track per column
    cols: Math.max(1, style.gridTemplateColumns.split(' ').length),
    pitch: tile ? tile.offsetHeight + (parseFloat(style.rowGap) || 0) : pitch,
    top: main.getBoundingClientRect().top - grid.getBoundingClientRect().top,
    height: main.clientHeight,
  };
}

/** Renders only the rows of a grid of `.group` tiles near the visible part of its scrolling `main` (from Fel Fhenor Assets). */
export function virtualGrid(
  grid: Signal<ElementRef<HTMLElement>>,
  count: Signal<number>,
) {
  const view = signal(NO_VIEW);
  const destroyRef = inject(DestroyRef);
  let schedule = () => {};

  // the first tiles can show up after the grid was measured (the icon list loads after the first render), and
  // padding changes don't resize the content box, so measure again whenever the count changes
  effect(() => {
    count();
    schedule();
  });

  afterNextRender(() => {
    const el = grid().nativeElement;
    const main = el.closest('main');
    if (!main) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      view.set(readView(el, main, view().pitch));
    };
    schedule = () => (frame ||= requestAnimationFrame(measure));
    const resize = new ResizeObserver(schedule);
    resize.observe(el, { box: 'border-box' });
    resize.observe(main);
    schedule();
    main.addEventListener('scroll', schedule, { passive: true });
    destroyRef.onDestroy(() => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      main.removeEventListener('scroll', schedule);
    });
  });

  return computed(() => gridWindow(count(), view()), {
    equal: (a, b) =>
      a.start === b.start &&
      a.end === b.end &&
      a.before === b.before &&
      a.after === b.after,
  });
}
