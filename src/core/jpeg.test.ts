import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodePhotoJpeg } from './photoJpeg';
import { encodeJpeg, encodeJpegWith, jpegQuantTables, optimalHuffmanTable, quantizeBlock } from './jpeg';
import { decodeJpegCoefficients, readJpeg, reconstructJpeg } from './jpegDecode';
import type { RgbaImage } from './png';

function image(w: number, h: number, f: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}

describe('jpegQuantTables', () => {
  it('Quality 50 é a tabela padrão e 100 é tudo 1; 0 vira 255', () => {
    const q50 = jpegQuantTables(50);
    expect([...q50.luma.subarray(0, 4)]).toEqual([16, 11, 12, 14]);
    expect([...jpegQuantTables(100).luma].every((v) => v === 1)).toBe(true);
    expect([...jpegQuantTables(0).chroma].every((v) => v === 255)).toBe(true);
  });
});

describe('quantizeBlock', () => {
  const flat = (v: number) => new Int16Array(64).fill(v);
  const table = new Uint8Array(64).fill(32);
  it('arredonda ao mais perto, o meio para longe de zero', () => {
    expect(quantizeBlock(flat(2), table)[0]).toBe(1); // 8·2/32 = 0,5
    expect(quantizeBlock(flat(-2), table)[0]).toBe(-1);
    expect(quantizeBlock(flat(1), table)[0]).toBe(0); // 0,25
    expect(quantizeBlock(flat(100), new Uint8Array(64).fill(16))[0]).toBe(50); // 8·100/16
  });
  it('imagem lisa: só o DC em cada bloco', () => {
    const c = quantizeBlock(flat(37), new Uint8Array(64).fill(4));
    expect(c[0]).toBe(74);
    expect([...c.subarray(1)].every((v) => v === 0)).toBe(true);
  });
});

describe('encodeJpeg', () => {
  const smooth = (x: number, y: number): [number, number, number] => [x * 7, y * 9, 128 + x - y];

  it('550 x 400 e 493 x 337 (não múltiplos de 16) dão um arquivo com SOF das dimensões certas e EOI no fim', () => {
    for (const [w, h] of [[550, 400], [493, 337], [1, 1], [17, 3]] as const) {
      const file = encodeJpeg(image(w, h, (x, y) => [x % 256, y % 256, 90]), { quality: 50, progressive: false, dpi: 72 });
      const parts = readJpeg(file);
      const sof = parts.segments.find((s) => s.marker === 0xc0)!;
      expect([(sof.payload[3]! << 8) | sof.payload[4]!, (sof.payload[1]! << 8) | sof.payload[2]!]).toEqual([w, h]);
      expect([file[file.length - 2], file[file.length - 1]]).toEqual([0xff, 0xd9]);
      expect(decodeJpegCoefficients(file).width).toBe(w);
    }
  });

  it('JFIF 1.1 com a densidade em dpi', () => {
    const app0 = readJpeg(encodeJpeg(image(8, 8, () => [1, 2, 3]), { quality: 80, progressive: false, dpi: 144 })).segments.find((s) => s.marker === 0xe0)!;
    expect([...app0.payload]).toEqual([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 144, 0, 144, 0, 0]);
  });

  it('a imagem volta perto do que entrou (decodificador de teste)', () => {
    const img = image(33, 17, smooth);
    const back = reconstructJpeg(decodeJpegCoefficients(encodeJpeg(img, { quality: 90, progressive: false, dpi: 72 })));
    let sum = 0;
    for (let i = 0; i < img.data.length; i++) if (i % 4 !== 3) sum += Math.abs(img.data[i]! - back.data[i]!);
    expect(sum / ((img.data.length * 3) / 4)).toBeLessThan(4);
  });

  it('progressivo: DC de todos e AC por banda, blocos não entrelaçados pela largura do componente', () => {
    const img = image(41, 23, (x, y) => [(x * 13) % 256, (y * 29) % 256, (x * y) % 256]);
    const base = decodeJpegCoefficients(encodeJpeg(img, { quality: 70, progressive: false, dpi: 72 }));
    const file = encodeJpeg(img, { quality: 70, progressive: true, dpi: 72 });
    const prog = decodeJpegCoefficients(file);
    expect(prog.progressive).toBe(true);
    // As cinco varreduras: DC dos três; Y 1–5; Cb 1–63; Cr 1–63; Y 6–63.
    const heads = readJpeg(file).scans.map((s) => [...s.header]);
    expect(heads).toEqual([
      [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0, 0],
      [1, 1, 0, 1, 5, 0],
      [1, 2, 0x11, 1, 63, 0],
      [1, 3, 0x11, 1, 63, 0],
      [1, 1, 0, 6, 63, 0],
    ]);
    // Largura 41: Y tem 6 blocos por linha e 3 linhas; croma (21 x 12) tem 3 por linha e 2 linhas.
    expect(prog.scanBlocks.slice(1)).toEqual([18, 6, 6, 18]);
    // Dentro da imagem (os blocos que as varreduras de AC cobrem) todos os coeficientes são iguais; nos blocos de preenchimento do MCU só o DC.
    const real = [[6, 3], [3, 2], [3, 2]] as const;
    for (let c = 0; c < 3; c++) {
      const [pc, bc] = [prog.components[c]!, base.components[c]!];
      for (let by = 0; by < pc.bh; by++) {
        for (let bx = 0; bx < pc.bw; bx++) {
          const at = (by * pc.bw + bx) * 64;
          const inside = bx < real[c]![0] && by < real[c]![1];
          const n = inside ? 64 : 1;
          expect([...pc.coef.subarray(at, at + n)], `componente ${c} bloco ${bx},${by}`).toEqual([...bc.coef.subarray(at, at + n)]);
        }
      }
    }
  });

  it('byte 0xFF no meio da entropia leva 0x00', () => {
    // Ruído: cria muitos bytes 0xFF na entropia.
    let seed = 12345;
    const noise = image(64, 64, () => [(seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8 & 255, (seed >> 4) & 255, (seed >> 12) & 255]);
    const file = encodeJpeg(noise, { quality: 100, progressive: false, dpi: 72 });
    const start = file.length - 2 - readJpeg(file).scans[0]!.rawLength;
    let ff = 0;
    for (let i = start; i < file.length - 2; i++) {
      if (file[i] === 0xff) {
        ff++;
        expect(file[i + 1], `posição ${i}`).toBe(0);
        i++;
      }
    }
    expect(ff).toBeGreaterThan(0);
    expect(decodeJpegCoefficients(file).width).toBe(64);
  });
});

describe('Huffman ótimo e encodeJpegWith', () => {
  it('optimalHuffmanTable dá códigos de até 16 bits, um símbolo por frequência usada e nenhum código só de uns', () => {
    const freq = new Float64Array(256);
    for (let i = 0; i < 40; i++) freq[i * 5] = (i + 1) ** 3; // muito desbalanceado: força o limite de 16 bits
    const t = optimalHuffmanTable(freq);
    const counts = t.subarray(0, 16);
    const symbols = t.subarray(16);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(symbols.length);
    expect(symbols.length).toBe(40);
    expect([...symbols].sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i * 5));
    // Desigualdade de Kraft com folga de um código (o reservado só de uns).
    const kraft = counts.reduce((s, n, i) => s + n / 2 ** (i + 1), 0);
    expect(kraft).toBeLessThan(1);
    // O símbolo mais frequente tem o código mais curto.
    expect(symbols[0]).toBe(195);
  });

  it('o JPEG com Huffman ótimo decodifica nos mesmos coeficientes do padrão e é menor', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
    const img = image(45, 37, (x, y) => [(x * 5 + (rnd() & 7)) & 255, (y * 6) & 255, ((x + y) * 3) & 255]);
    const tables = jpegQuantTables(60);
    const base = { tables, density: { unit: 0 as const, x: 1, y: 1 }, progressive: false };
    const std = encodeJpegWith(img, { ...base, huffman: 'standard' });
    const opt = encodeJpegWith(img, { ...base, huffman: 'optimal' });
    expect(opt.length).toBeLessThan(std.length);
    const a = decodeJpegCoefficients(std);
    const b = decodeJpegCoefficients(opt);
    for (let c = 0; c < 3; c++) expect([...b.components[c]!.coef]).toEqual([...a.components[c]!.coef]);
  });

  it('encodeJpeg continua dando os bytes do encodeJpegWith com as tabelas padrão e a densidade em dpi', () => {
    const img = image(20, 20, (x, y) => [x * 10, y * 10, 90]);
    const a = encodeJpeg(img, { quality: 75, progressive: false, dpi: 96 });
    const b = encodeJpegWith(img, { tables: jpegQuantTables(75), huffman: 'standard', density: { unit: 1, x: 96, y: 96 }, progressive: false });
    expect([...a]).toEqual([...b]);
  });

  it('o APP14 vai logo depois do APP0', () => {
    const img = image(8, 8, () => [10, 20, 30]);
    const f = encodeJpegWith(img, { tables: jpegQuantTables(50), huffman: 'standard', density: { unit: 0, x: 1, y: 1 }, app14: Uint8Array.from([1, 2, 3]), progressive: false });
    expect(readJpeg(f).segments.slice(0, 2).map((s) => s.marker)).toEqual([0xe0, 0xee]);
  });
});

// Ruído determinístico (LCG): a varredura cresce com o tamanho e com a Quality, sem depender de Math.random.
function noise(w: number, h: number, seed: number): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  let s = seed >>> 0;
  for (let i = 0; i < w * h; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const base = (s >>> 24) & 255;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i * 4] = (base + ((s >>> 24) & 63)) & 255;
    data[i * 4 + 1] = (base * 3 + ((s >>> 16) & 63)) & 255;
    data[i * 4 + 2] = (255 - base + ((s >>> 8) & 63)) & 255;
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

describe('varredura grande (a entropia não passa por argumentos de função)', () => {
  // 500 x 400 de ruído a Quality 95: ~240 mil bytes de entropia numa varredura só (o baseline), muito acima do que `push(...bytes)` aguenta na pilha.
  const big = noise(500, 400, 7);

  it('baseline: uma varredura de mais de 200 mil bytes sai sem erro, com SOI, EOI e a imagem inteira de volta no decodificador', () => {
    const file = encodeJpeg(big, { quality: 95, progressive: false, dpi: 72 });
    const parts = readJpeg(file);
    expect(parts.scans).toHaveLength(1);
    expect(parts.scans[0]!.rawLength).toBeGreaterThan(200_000);
    expect([file[0], file[1], file[file.length - 2], file[file.length - 1]]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    const back = decodeJpegCoefficients(file);
    expect([back.width, back.height]).toEqual([500, 400]);
    // Compara a luminância (o croma é 4:2:0 e perde o ruído por pixel): a entropia inteira foi gravada se a imagem toda volta com o brilho certo, até o último bloco.
    const pixels = reconstructJpeg(back);
    const luma = (d: Uint8Array, i: number): number => 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
    let sum = 0;
    let lastRows = 0;
    for (let i = 0; i < big.data.length; i += 4) {
      const err = Math.abs(luma(big.data, i) - luma(pixels.data, i));
      sum += err;
      if (i >= big.data.length - 4 * 500 * 16) lastRows += err;
    }
    expect(sum / (500 * 400)).toBeLessThan(4);
    expect(lastRows / (500 * 16)).toBeLessThan(4);
  });

  it('progressivo: as varreduras de AC grandes também saem inteiras, e os coeficientes são os do baseline', () => {
    const file = encodeJpeg(big, { quality: 95, progressive: true, dpi: 72 });
    const parts = readJpeg(file);
    expect(parts.scans).toHaveLength(5);
    expect(Math.max(...parts.scans.map((s) => s.rawLength))).toBeGreaterThan(100_000);
    const prog = decodeJpegCoefficients(file);
    const base = decodeJpegCoefficients(encodeJpeg(big, { quality: 95, progressive: false, dpi: 72 }));
    for (let c = 0; c < 3; c++) expect(prog.components[c]!.coef).toEqual(base.components[c]!.coef);
  });

  it('Huffman ótimo (o JPEG do original para o Bitmap Photo) numa imagem grande também sai sem erro', () => {
    const file = encodePhotoJpeg(big, 100, true);
    expect(readJpeg(file).scans[0]!.rawLength).toBeGreaterThan(100_000);
    expect(decodeJpegCoefficients(file).width).toBe(500);
  });

  // Os hashes são os do código anterior (que empurrava a varredura com `push(...)`): a troca por um laço não muda nenhum byte do que já saía.
  const SAME_AS_BEFORE: readonly (readonly [string, string])[] = [
    ['encodeJpeg 1x1 q50 prog=false', '39fd7f6988ce408cafe6f49e52225c913ce402d801ab54809766223fe5e2b0b2'],
    ['encodeJpeg 1x1 q50 prog=true', '730b15facdc9057c07ed446bc1c5dff814aa6ab188fe94d820504f0023476fe8'],
    ['encodeJpeg 1x1 q95 prog=false', 'a1e727c79bb4291165e7d5f59b47e3685cab3260ce56b64d28b7b5d7d7869d68'],
    ['encodeJpeg 1x1 q95 prog=true', '52601feb45210f0abdf595aac58542ef3e3392452949be800b14a203f2d52da4'],
    ['photo 1x1 deblock=false', 'a961384ce581adfaf2a3820514743e07c3c2175ea85612ccfa2163dc715b47c8'],
    ['photo 1x1 deblock=true', '3086c9d82ea9c059b5b6241f06d5d960cfd9e5054f5915a9224d8139f7a27e93'],
    ['encodeJpeg 17x3 q50 prog=false', '2deb641737705b20b4a49c9a4562513ade92682f6be770fd205f96a1703d6916'],
    ['encodeJpeg 17x3 q50 prog=true', '6b45ba68a8dc4222a3c2440fe2ba11d53caa22a01ca3b53fa3258f1e0132f7e0'],
    ['encodeJpeg 17x3 q95 prog=false', 'cdd0d25225ab3ac09ffac762ae0929dcb6c8612d053ad5869a1eebc1ece240f6'],
    ['encodeJpeg 17x3 q95 prog=true', 'a454b51f03e80d23286d55d401ef04d83ed18606a7af57425b241f932ccd6033'],
    ['photo 17x3 deblock=false', '0347d1e16901d5511a0458e29efbccbf04bde503a400381eb9d9a973c2f81bb2'],
    ['photo 17x3 deblock=true', '2de990b217ea7d1dd6ada2e6a19874f86d20a6f69e880b220b987f0589124022'],
    ['encodeJpeg 64x48 q50 prog=false', '86fc3667020d2641fd9ac335f2d8d8683f9fa8142d7238d6e18fb7236e1b7666'],
    ['encodeJpeg 64x48 q50 prog=true', 'ce760e4f63a2af152471a0a3cd2dd54f761cff46264bdb15921d6291af416ffe'],
    ['encodeJpeg 64x48 q95 prog=false', '7ba8b9319bb97f18b9d4a4edfb7f166ddf26ee188055ff3611881db48cac136c'],
    ['encodeJpeg 64x48 q95 prog=true', 'fb7f7a33b7daaf3f8ecf348b251ff871ea37d78ae25e385409b1b6637ef989af'],
    ['photo 64x48 deblock=false', '081cd97ebd701b899d9c06d7e4da3819c8eb7ac10514964829ac470b5fe2c904'],
    ['photo 64x48 deblock=true', 'a02242563a47b51f6dcea20ad7b5b774ea2a831dec26efe5d2945ec775a00649'],
    ['encodeJpeg 150x120 q50 prog=false', '22939d00367da5a33c322432dfec627a9856c57aaf4668016cdc2bd3994a52d9'],
    ['encodeJpeg 150x120 q50 prog=true', 'e0746b5872a4b926fb32facde86018784a8fdb344f9960777c5c362893ff762b'],
    ['encodeJpeg 150x120 q95 prog=false', '90318421021dc2f7f285dc72cb8b13b744515dac7e59757b2df89ac0b90d4d60'],
    ['encodeJpeg 150x120 q95 prog=true', 'dbc60bf9ef850c1b559de2584a6359e8084359f1abc3c7b953be2d1e046c77c0'],
    ['photo 150x120 deblock=false', '1de184eb1277a0f01a48dbbad5b9aaff316491cc694b2ae9136a73b3c7d7b5c5'],
    ['photo 150x120 deblock=true', 'c0d07063416861e46b61096522303a7abf60a4b2de8bd78b5865572a60516559'],
    ['encodeJpeg 260x200 q50 prog=false', 'cb43a3c856cf3d5ce086514bf69e8cfbfe1400e34b2666ba6e965cdb3301769b'],
    ['encodeJpeg 260x200 q50 prog=true', 'fc17cacdcb450c9b601d8289977c610b12c1620e58495f25c7fe1cb5fb497668'],
    ['encodeJpeg 260x200 q95 prog=false', '68338a231b8cb2e6df44afbd7bbe0ac635ecacd2cc28f71856322463dfb70705'],
    ['encodeJpeg 260x200 q95 prog=true', '3cbfdf1f9f6a7ac233aaa8519d0e9e47b4b05f07eb4ab1bd8f6eacfccde9ea10'],
    ['photo 260x200 deblock=false', '31aa03c93fa5c36bebd1aa1d23c9e89df50fcf94b4279af1d5910fcdceea9a6c'],
    ['photo 260x200 deblock=true', '3305e434611d5609e3609695f901dfff47892e5d3a399d034eebaa94f71434a4'],
  ];

  it('as saídas que já funcionavam (de 1 x 1 a 260 x 200, baseline, progressivo e o original) continuam iguais byte a byte', () => {
    const made = new Map<string, string>();
    for (const [w, h] of [[1, 1], [17, 3], [64, 48], [150, 120], [260, 200]] as const) {
      for (const quality of [50, 95]) {
        for (const progressive of [false, true]) {
          made.set(`encodeJpeg ${w}x${h} q${quality} prog=${progressive}`, sha256(encodeJpeg(noise(w, h, w * 31 + h), { quality, progressive, dpi: 144 })));
        }
      }
      for (const deblocking of [false, true]) made.set(`photo ${w}x${h} deblock=${deblocking}`, sha256(encodePhotoJpeg(noise(w, h, w + h), 80, deblocking)));
    }
    expect([...made.keys()]).toEqual(SAME_AS_BEFORE.map(([name]) => name));
    for (const [name, hash] of SAME_AS_BEFORE) expect(made.get(name), name).toBe(hash);
  });
});
