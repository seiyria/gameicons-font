export interface GridView {
  cols: number;
  /** one row's height plus the row gap */
  pitch: number;
  /** visible area in px, relative to the grid's top edge */
  top: number;
  height: number;
}

export interface GridWindow {
  start: number;
  end: number;
  /** empty space above and below the rendered rows, in px */
  before: number;
  after: number;
}

const OVERSCAN_ROWS = 3;

/** Which items to render so only the rows near the visible area exist. */
export function gridWindow(count: number, v: GridView): GridWindow {
  const rows = Math.ceil(count / v.cols);
  const last = Math.min(
    rows,
    Math.max(0, Math.ceil((v.top + v.height) / v.pitch) + OVERSCAN_ROWS),
  );
  const first = Math.min(
    last,
    Math.max(0, Math.floor(v.top / v.pitch) - OVERSCAN_ROWS),
  );
  return {
    start: first * v.cols,
    end: Math.min(count, last * v.cols),
    before: first * v.pitch,
    after: (rows - last) * v.pitch,
  };
}
