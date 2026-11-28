// Canvas factory for the procedural art. The game uses DOM canvases; the compat art exporter (compat/art.ts) swaps in
// node-canvas so the very same drawing code can be rendered to PNGs offline (desktop port assets).
export type CanvasFactory = (w: number, h: number) => HTMLCanvasElement;

let factory: CanvasFactory = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
};

export function newCanvas(w: number, h: number): HTMLCanvasElement { return factory(w, h); }
export function setCanvasFactory(f: CanvasFactory): void { factory = f; }
