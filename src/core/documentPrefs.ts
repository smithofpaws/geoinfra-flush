// Preferências do programa que o  acrescenta: o padrão do documento novo (Make Default e o último fps posto pela janela ou pelo FPS do
// Properties) e as seções PUBLISH e PROPERTIES abertas ou recolhidas. Do programa, como no original: fora do
// documento, do Desfazer e do .nfl; o main só lê e grava o texto em userData/document-prefs.json. Puro e imutável.

import { FACTORY_DOCUMENT_DEFAULTS, type DocumentDefaults, type GridAccuracy, type GuideAccuracy, type GuideSettings, type RulerUnit, type SnapAlignSettings } from './document';
import { FRAME_RATE_RANGE, STAGE_SIZE_RANGE, isOnTwip } from './documentProperties';
import { FACTORY_SNAP_ALIGN_SETTINGS, SNAP_ALIGN_FIELD_RANGE } from './editSnapping';
import { FACTORY_GRID_SETTINGS, GRID_ACCURACY_ITEMS, GRID_SPACING_RANGE, type GridDefaults } from './grid';
import { FACTORY_GUIDE_SETTINGS, normalizeGuideSettings } from './guides';
import { canonicalColor } from './color';

export type PropertiesSection = 'publish' | 'properties';

export interface DocumentPrefs {
  /** O documento novo: Make Default grava tudo; rememberFrameRate só o fps. */
  readonly defaults: DocumentDefaults;
  /** Seções abertas do Properties do documento (true = aberta). */
  readonly sections: Readonly<Record<PropertiesSection, boolean>>;
  /** Save Default da janela Edit Guides (o documento novo nasce com estes). Inválido ou ausente = fábrica. */
  readonly guides: GuideSettings;
  /** Save Default da Edit Grid (tudo menos Snap to grid): o documento novo nasce com estes. */
  readonly grid: GridDefaults;
  /** O último Snap to grid escolhido (menu, atalho, janelas): o documento novo nasce com ele. */
  readonly gridSnap: boolean;
  /** Show over objects (do programa, vale para todos os documentos, não vai no arquivo). */
  readonly gridOver: boolean;
  /** Save Default da Edit Snapping (Stage border, Object spacing e centros). */
  readonly snapAlign: SnapAlignSettings;
  /** A Edit Snapping abre em Advanced. */
  readonly snappingAdvanced: boolean;
}

const { snap: _factoryGridSnap, ...FACTORY_GRID_DEFAULTS } = FACTORY_GRID_SETTINGS;

/** O padrão de fábrica e as duas seções abertas. */
export const FACTORY_DOCUMENT_PREFS: DocumentPrefs = {
  defaults: FACTORY_DOCUMENT_DEFAULTS,
  sections: { publish: true, properties: true },
  guides: FACTORY_GUIDE_SETTINGS,
  grid: FACTORY_GRID_DEFAULTS,
  gridSnap: false,
  gridOver: false,
  snapAlign: FACTORY_SNAP_ALIGN_SETTINGS,
  snappingAdvanced: false,
};

const PREFS_VERSION = 1;
const UNITS: readonly RulerUnit[] = ['inches', 'inchesDecimal', 'points', 'centimeters', 'millimeters', 'pixels'];
const ACCURACIES: readonly GuideAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Cada campo fora do conhecido volta ao de fábrica sozinho. */
function parseGuides(v: unknown): GuideSettings {
  const g = isObject(v) ? v : {};
  const f = FACTORY_GUIDE_SETTINGS;
  return normalizeGuideSettings({
    color: typeof g.color === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(g.color) ? g.color : f.color,
    show: typeof g.show === 'boolean' ? g.show : f.show,
    lock: typeof g.lock === 'boolean' ? g.lock : f.lock,
    snap: typeof g.snap === 'boolean' ? g.snap : f.snap,
    accuracy: ACCURACIES.includes(g.accuracy as GuideAccuracy) ? (g.accuracy as GuideAccuracy) : f.accuracy,
  });
}

/** Cada campo fora do conhecido volta ao de fábrica sozinho (espaçamento no twip de 1 a 288). */
function parseGrid(v: unknown): GridDefaults {
  const g = isObject(v) ? v : {};
  const f = FACTORY_GRID_DEFAULTS;
  const spacing = (x: unknown, fallback: number): number =>
    typeof x === 'number' && Number.isFinite(x) && x >= GRID_SPACING_RANGE.min && x <= GRID_SPACING_RANGE.max && Math.abs(x * 20 - Math.round(x * 20)) < 1e-6 ? x : fallback;
  const color = typeof g.color === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(g.color) ? canonicalColor(g.color) : undefined;
  return {
    color: color ?? f.color,
    show: typeof g.show === 'boolean' ? g.show : f.show,
    horizontal: spacing(g.horizontal, f.horizontal),
    vertical: spacing(g.vertical, f.vertical),
    accuracy: GRID_ACCURACY_ITEMS.some((i) => i.id === g.accuracy) ? (g.accuracy as GridAccuracy) : f.accuracy,
  };
}

function parseSnapAlign(v: unknown): SnapAlignSettings {
  const a = isObject(v) ? v : {};
  const f = FACTORY_SNAP_ALIGN_SETTINGS;
  const field = (x: unknown, fallback: number): number => (typeof x === 'number' && Number.isInteger(x) && x >= SNAP_ALIGN_FIELD_RANGE.min && x <= SNAP_ALIGN_FIELD_RANGE.max ? x : fallback);
  return {
    stageBorder: field(a.stageBorder, f.stageBorder),
    spacingH: field(a.spacingH, f.spacingH),
    spacingV: field(a.spacingV, f.spacingV),
    hCenter: typeof a.hCenter === 'boolean' ? a.hCenter : f.hCenter,
    vCenter: typeof a.vCenter === 'boolean' ? a.vCenter : f.vCenter,
  };
}

/** null, JSON inválido ou outra versão → fábrica; um campo fora da faixa volta sozinho ao de fábrica. */
export function parseDocumentPrefs(text: string | null): DocumentPrefs {
  if (text === null) return FACTORY_DOCUMENT_PREFS;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return FACTORY_DOCUMENT_PREFS;
  }
  if (!isObject(root) || root.version !== PREFS_VERSION) return FACTORY_DOCUMENT_PREFS;
  const d = isObject(root.defaults) ? root.defaults : {};
  const s = isObject(root.sections) ? root.sections : {};
  const f = FACTORY_DOCUMENT_DEFAULTS;
  return {
    defaults: {
      width: inRange(d.width, STAGE_SIZE_RANGE.min, STAGE_SIZE_RANGE.max) && isOnTwip(d.width) ? d.width : f.width,
      height: inRange(d.height, STAGE_SIZE_RANGE.min, STAGE_SIZE_RANGE.max) && isOnTwip(d.height) ? d.height : f.height,
      frameRate: inRange(d.frameRate, FRAME_RATE_RANGE.min, FRAME_RATE_RANGE.max) ? d.frameRate : f.frameRate,
      backgroundColor: typeof d.backgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.backgroundColor) ? d.backgroundColor.toLowerCase() : f.backgroundColor,
      rulerUnits: UNITS.includes(d.rulerUnits as RulerUnit) ? (d.rulerUnits as RulerUnit) : f.rulerUnits,
      embedFonts: typeof d.embedFonts === 'boolean' ? d.embedFonts : f.embedFonts,
    },
    sections: {
      publish: typeof s.publish === 'boolean' ? s.publish : true,
      properties: typeof s.properties === 'boolean' ? s.properties : true,
    },
    guides: parseGuides(root.guides),
    grid: parseGrid(root.grid),
    gridSnap: typeof root.gridSnap === 'boolean' ? root.gridSnap : false,
    gridOver: typeof root.gridOver === 'boolean' ? root.gridOver : false,
    snapAlign: parseSnapAlign(root.snapAlign),
    snappingAdvanced: typeof root.snappingAdvanced === 'boolean' ? root.snappingAdvanced : false,
  };
}

export function serializeDocumentPrefs(p: DocumentPrefs): string {
  return (
    JSON.stringify(
      { version: PREFS_VERSION, defaults: p.defaults, sections: p.sections, guides: p.guides, grid: p.grid, gridSnap: p.gridSnap, gridOver: p.gridOver, snapAlign: p.snapAlign, snappingAdvanced: p.snappingAdvanced },
      null,
      2,
    ) + '\n'
  );
}

/** O OK da janela e o FPS do Properties (Enter, Tab e arraste): o fps do documento novo. A Timeline e o Cancel não chamam. */
export function rememberFrameRate(p: DocumentPrefs, fps: number): DocumentPrefs {
  return { ...p, defaults: { ...p.defaults, frameRate: fps } };
}

/** Make Default: tamanho, fps, fundo e unidade da janela. */
export function makeDefault(p: DocumentPrefs, defaults: DocumentDefaults): DocumentPrefs {
  return { ...p, defaults };
}

export function toggleSection(p: DocumentPrefs, section: PropertiesSection): DocumentPrefs {
  return { ...p, sections: { ...p.sections, [section]: !p.sections[section] } };
}

/** O Save Default da janela Edit Guides: os cinco valores (o original guarda o Snap em outra chave; aqui vão juntos). O Make Default não os apaga. */
export function saveGuideDefault(p: DocumentPrefs, s: GuideSettings): DocumentPrefs {
  return { ...p, guides: normalizeGuideSettings(s) };
}

/** O Save Default da Edit Grid (tudo menos Snap to grid; a cor na forma canônica). */
export function saveGridDefault(p: DocumentPrefs, d: GridDefaults): DocumentPrefs {
  return { ...p, grid: { ...d, color: canonicalColor(d.color) ?? FACTORY_GRID_DEFAULTS.color } };
}

/** O último Snap to grid escolhido (menu, atalho ou janelas). */
export function rememberGridSnap(p: DocumentPrefs, on: boolean): DocumentPrefs {
  return p.gridSnap === on ? p : { ...p, gridSnap: on };
}

/** Show over objects (vale no clique da caixa, também se a janela terminar em Cancel). */
export function setGridOver(p: DocumentPrefs, on: boolean): DocumentPrefs {
  return p.gridOver === on ? p : { ...p, gridOver: on };
}

/** O Save Default da Edit Snapping (o Snap Align e o Snap to Pixels já são estado do programa que sobrevive ao documento novo). */
export function saveSnapAlignDefault(p: DocumentPrefs, s: SnapAlignSettings): DocumentPrefs {
  return { ...p, snapAlign: s };
}

/** A Edit Snapping abre no último modo (Advanced ou Basic). */
export function setSnappingAdvanced(p: DocumentPrefs, on: boolean): DocumentPrefs {
  return p.snappingAdvanced === on ? p : { ...p, snappingAdvanced: on };
}
