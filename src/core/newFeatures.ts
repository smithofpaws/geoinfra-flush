// A página New Features: o que mudou na versão instalada e o que só o Flush tem. É dado puro, em inglês como a interface, e fica fora do
// documento, do Desfazer e das preferências. O texto não cita o original (regra do projeto).
import { APP_NAME } from './packaging';

export interface FeatureNote {
  readonly text: string;
}
export interface ReleaseNotes {
  /** N.N.N, como no package.json. */
  readonly version: string;
  readonly notes: readonly FeatureNote[];
}
export interface FlushOnlyFeature {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export const NEW_FEATURES_TITLE = 'New Features';

/** Da mais nova para a mais velha; a do package.json é obrigatória (teste): subir a versão sem escrever a entrada quebra o npm test. */
export const RELEASE_NOTES: readonly ReleaseNotes[] = [
  {
    version: '0.13.0',
    notes: [
      {
        text: 'File > Import > Import to Stage and Import to Library open AutoCAD DXF (*.dxf) drawings, and a DXF file can be dropped on the window: lines, arcs, circles and polylines become thin strokes in one group on the current layer (a Graphic in the Library), with the colors of the drawing, scaled to fit the frame of its extents.',
      },
      {
        text: 'DXF files saved by current programs (AutoCAD 2000 to 2018, LibreCAD, QCAD) also open: polylines with arcs and width, ellipses, splines, solid hatches and solid fills, true colors and transparency. What is not read is listed in the Output panel, one line per type.',
      },
      {
        text: 'The TEXT and MTEXT of a DXF drawing become Static text fields, with the font of its style (or the Font Mapping choice), height, alignment, rotation, width factor, slant, line breaks and the MTEXT format codes.',
      },
      { text: 'The page of the published repository opens with the Flush banner, the line that says what Flush does and a screenshot.' },
    ],
  },
  {
    version: '0.12.0',
    notes: [
      {
        text: 'Preferences > Flush has a "Hide features unavailable in Flush" option, on by default: tools, Properties rows, Preferences pages and menu items that Flush does not use are hidden. Turn it off to see them again, shown disabled.',
      },
      { text: 'Warnings, confirmations and error messages have new wording, with the same values, limits and consequences as before.' },
      {
        text: 'About Flush shows the copyright holder and the license. The program icon has its own license: all rights reserved, redistributed only unmodified inside the official packages.',
      },
      { text: 'The comments in the published source code explain the reason, the measure and the behavior on their own.' },
    ],
  },
  {
    version: '0.11.0',
    notes: [
      {
        text: 'Flush updates itself: it checks for a new version when it opens and every 6 hours, downloads it in the background, verifies it and offers Restart now or Later (Later installs it when Flush closes). Help > Updates... checks right away, and Preferences > Flush can turn the automatic check off.',
      },
      { text: 'FLA documents from the two file formats older than the previous one open with the same content, screens and drawing as the current format.' },
    ],
  },
  {
    version: '0.10.0',
    notes: [
      { text: 'FLA documents in the previous file format open with the same content as the current format, and save back as FLA.' },
      { text: 'Bold text, repeated strokes and pasted bitmaps keep their look when a document is saved as FLA.' },
      {
        text: 'Slide presentations and form applications open with their screens: the Screen Outline panel beside the stage, each screen with its own timeline, editable with Undo and saved in .nfl documents. Saving them as FLA, testing and exporting them are not available yet.',
      },
      { text: 'Invisible buttons (only the Hit frame drawn) show their hit area on the stage in translucent cyan.' },
    ],
  },
  {
    version: '0.9.0',
    notes: [
      { text: 'The program is now called Flush and has a new icon: a three-arm swirl in the GeoInfra colors.' },
      { text: 'Labels that named other products now say SWF for the movie and its player, and FLA for the document type.' },
      { text: 'Test Movie, Test Scene and Publish Preview no longer show third-party names in the player messages.' },
      { text: 'FLA files whose internal parts have long names (such as "Page 1" or "Symbol 1") open.' },
      { text: 'Text in FLA files that records a Windows character set opens without losing its keyframe.' },
      { text: 'Lossless bitmaps stored without compression open in FLA and XFL files.' },
      { text: 'Rectangle and oval primitives open as drawing objects with the same shape.' },
      {
        text: 'Preferences, recovery copies and documents from the versions with the previous name are no longer read; .nfl documents have their own file type.',
      },
      { text: 'Flush is free software under the GPL-3.0 or later; the packages include the license and the third-party notices.' },
      { text: 'The welcome screen follows the GeoInfra icon family, and New Features opens this page.' },
    ],
  },
];

/** O que o Flush tem e o original não. */
export const FLUSH_ONLY_FEATURES: readonly FlushOnlyFeature[] = [
  {
    id: 'mcp-server',
    title: 'MCP server',
    text: 'A local MCP server (127.0.0.1, port 7450 by default) lets other programs, AI assistants included, read, draw, edit, animate, save and export documents. Preferences > Flush.',
  },
  { id: 'theme', title: 'Light theme', text: 'Dark, Light or the system setting. Preferences > Flush > Theme.' },
  { id: 'interface-scale', title: 'Interface scale', text: 'Menus, panels and dialogs from 75% to 200%. Preferences > Flush > Interface scale.' },
  {
    id: 'auto-recovery',
    title: 'Auto-Recovery',
    text: 'A recovery copy of every changed document each minute; after a crash, Flush offers to restore it.',
  },
  {
    id: 'help',
    title: 'Local help',
    text: 'Help (F1) lists every tool, menu command and panel with its current shortcuts, with search and without network.',
  },
  {
    id: 'svg-import',
    title: 'SVG import',
    text: 'Import SVG to the Stage or to the Library, with gradients, symbols, clipping paths, masks and text.',
  },
  { id: 'svg-export', title: 'SVG export', text: 'Export Image also writes SVG.' },
  {
    id: 'video-export',
    title: 'MP4 and WebM',
    text: 'Export Movie writes MP4 and WebM video, in the background, showing its progress.',
  },
  {
    id: 'html-canvas',
    title: 'HTML Canvas',
    text: 'Export HTML Canvas writes a single .html file with the movie and its player.',
  },
  {
    id: 'xfl',
    title: 'XFL documents',
    text: 'Opens FLA files in the XFL format, zipped or as a folder, with the Library, text, bitmaps and filters.',
  },
  { id: 'font-files', title: 'Fonts from files', text: 'Font Mapping loads a missing font from an .otf, .ttf or .ttc file.' },
  {
    id: 'folders',
    title: 'Start folders',
    text: 'The Open and Export dialogs start in the last used folder or in a fixed one. Preferences > Flush.',
  },
  { id: 'linux', title: 'Windows and Linux', text: 'Portable packages for Windows and Linux, x64 and arm64.' },
];

/** As novidades da versão, ou null se ninguém as escreveu. */
export function releaseNotesFor(version: string): ReleaseNotes | null {
  return RELEASE_NOTES.find((r) => r.version === version) ?? null;
}

export interface NewFeaturesPage {
  readonly title: string;
  readonly version: string;
  readonly release: { readonly heading: string; readonly notes: readonly string[]; readonly message: string | null };
  readonly flushOnly: { readonly heading: string; readonly items: readonly { readonly id: string; readonly title: string; readonly text: string }[] };
}

/** O que a janela mostra: as novidades da versão em cima (ou "No notes for this version.") e, embaixo, o que só o Flush tem. */
export function newFeaturesPage(version: string): NewFeaturesPage {
  const release = releaseNotesFor(version);
  return {
    title: NEW_FEATURES_TITLE,
    version,
    release: {
      heading: `What's new in ${APP_NAME} ${version}`,
      notes: release ? release.notes.map((n) => n.text) : [],
      message: release ? null : 'No notes for this version.',
    },
    flushOnly: {
      heading: `Only in ${APP_NAME}`,
      items: FLUSH_ONLY_FEATURES.map(({ id, title, text }) => ({ id, title, text })),
    },
  };
}
