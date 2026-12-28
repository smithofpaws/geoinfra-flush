// A tela de mentira dos testes do desenho de vídeo: anota o que foi amostrado por padrão (imagem e transparência), os caminhos preenchidos e as
// composições, e o getImageData diz quais quadros a tela recebeu. Uma imagem fechada não se desenha.
export interface FakeImage {
  readonly tag: string;
  readonly width: number;
  readonly height: number;
  pixels?: number[];
  closed?: boolean;
  close?(): void;
}

export interface Painted {
  readonly image: FakeImage;
  readonly alpha: number;
}

const paths: number[][][] = [];
const composites: string[] = [];
let readers: FakeImage[] = [];

function screen(width: number, height: number) {
  const painted: Painted[] = [];
  const canvas = { width, height, getContext: () => ctx } as { width: number; height: number; pixels?: number[]; getContext(): CanvasRenderingContext2D };
  const state: Record<string, unknown> = { fillStyle: '', globalAlpha: 1, globalCompositeOperation: 'source-over' };
  const stack: Record<string, unknown>[] = [];
  const own: Record<string, (...args: never[]) => unknown> = {
    save: () => void stack.push({ ...state }),
    restore: () => void Object.assign(state, stack.pop()),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getContextAttributes: () => ({ willReadFrequently: true }),
    createPattern: (image: FakeImage) => {
      if (image.closed) throw new Error(`imagem fechada: ${image.tag}`);
      return { image, setTransform: () => undefined };
    },
    fillRect: () => {
      const style = state.fillStyle as { image?: FakeImage };
      if (style.image) painted.push({ image: style.image, alpha: state.globalAlpha as number });
    },
    fill: (path: { points?: number[][] }) => void (path?.points && paths.push(path.points)),
    drawImage: (image: FakeImage & { painted?: Painted[] }) => {
      if (image.closed) throw new Error(`imagem fechada: ${image.tag}`);
      if (image.painted) painted.push(...image.painted);
      else readers.push(image);
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      // Os quadros pintados, pelo número de cada um, para a imagem lida de volta.
      const tags = [...new Set(painted.map((p) => p.image.tag))].sort().join(' ');
      for (let i = 0; i < tags.length && i < data.length; i++) data[i] = tags.charCodeAt(i);
      return { data, width: w, height: h };
    },
    putImageData: (image: { data: Uint8ClampedArray }) => void (canvas.pixels = [...image.data]),
  };
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key === 'canvas') return Object.assign(canvas, { painted });
      if (key in target) return target[key];
      return own[key] ?? (() => undefined);
    },
    set(target, key: string, value) {
      if (key === 'globalCompositeOperation') composites.push(value as string);
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { canvas, ctx, painted };
}

export const fakeCanvases = {
  paths,
  composites,
  screen,
  bitmap(tag: string, width: number, height: number): FakeImage {
    const image: FakeImage = { tag, width, height, closed: false, close: () => void (image.closed = true) };
    return image;
  },
  reset(): void {
    paths.length = 0;
    composites.length = 0;
    readers = [];
  },
};

/** O módulo canvasFactory com as telas de mentira. A leitura de uma imagem devolve pixels cinza, para o recolorido ter o que mudar. */
export const factory = {
  newCanvas: (width = 300, height = 150) => screen(width, height).canvas,
  readsFrequently: () => true,
  context2d: (canvas: { getContext(): CanvasRenderingContext2D }) => {
    const ctx = canvas.getContext();
    return new Proxy(ctx, {
      get(target, key: string) {
        if (key !== 'getImageData') return Reflect.get(target, key);
        return (x: number, y: number, w: number, h: number) =>
          readers.length ? { data: new Uint8ClampedArray(w * h * 4).map((_v, i) => (i % 4 === 3 ? 255 : 100)), width: w, height: h } : target.getImageData(x, y, w, h);
      },
      set: (target, key: string, value) => Reflect.set(target, key, value),
    });
  },
};

/** `stub` = o vi.stubGlobal do teste. */
export function stubDrawingGlobals(stub: (name: string, value: unknown) => void): void {
  stub(
    'ImageData',
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  stub(
    'Path2D',
    class {
      readonly points: number[][] = [];
      moveTo(x: number, y: number) {
        this.points.push([x, y]);
      }
      lineTo(x: number, y: number) {
        const [x0, y0] = this.points[0] ?? [];
        if (x !== x0 || y !== y0) this.points.push([x, y]);
      }
      quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
        this.lineTo(x, y);
      }
      closePath() {}
      rect() {}
      arc() {}
    },
  );
}
