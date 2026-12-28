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
    version: '0.18.0',
    notes: [
      {
        text: 'Embedded video of FLA files has its picture: on the stage, when the Timeline plays, in the Library preview and in exported images, GIF and video. SWF, HTML Canvas and SVG files are still written without it, with a line in the Output panel.',
      },
      {
        text: 'With Edit Multiple Frames on, a selection in several keyframes works with Group, Ungroup, Break Apart, Arrange, Align, the Free Transform tool, the Transform, Combine Objects and Shape commands, Cut, Copy, Paste, Duplicate, Alt+drag, Convert to Symbol and Distribute to Layers, and the Info, Transform and Properties panels, each as one Undo step. Edit > Paste Special works too. A locked layer shows only the current frame, with Onion Skin too, and with both on the frames inside a tween show dimmed.',
      },
      {
        text: 'Symbols with a tween inside show its in-between frames on the stage, with Onion Skin and in exported images, GIF, video, SVG and HTML Canvas, and W and H in Properties count them.',
      },
      {
        text: 'Slide presentations export to MP4, WebM and GIF, showing each slide in turn for the time set in Seconds per slide, and export_image and export_movie in MCP take them too.',
      },
      {
        text: 'Screens of a presentation can be cut, copied and pasted from the Screen Outline, with their nested screens and also into another document, and Hide Screen chooses whether a slide shows dimmed on the stage while another one is edited. Shift and Ctrl choose several screens, to delete, drag, copy, paste or hide them in one step.',
      },
      {
        text: 'File > Export > Export Image saves the current slide of a presentation as PNG, JPEG or SVG, with the root and parent screens below it.',
      },
      {
        text: 'Bitmaps with Enable deblocking are filtered on the stage and in exports, and so are the others when Publish Settings > Enable JPEG deblocking is on, which also marks them in the SWF.',
      },
      {
        text: 'MCP: new_document creates a slide presentation, and list_slides, insert_slide, select_slide, rename_slide, move_slide and delete_slide edit it, each change as one Undo step. import_image puts a PNG, JPEG, GIF or BMP on the stage or in the Library.',
      },
      {
        text: 'Drawing or dropping a shape over another one keeps the fills closed in more cases: points between two grid positions, as in FLA files, and curves that almost fold back on themselves.',
      },
      {
        text: 'Sounds start whole on slow audio outputs, the Library preview plays to the end of the sound, and the exported HTML Canvas page starts its sound together with the picture.',
      },
      {
        text: 'Images with a side longer than 65,535 pixels are refused with a message, instead of making an NFL file that does not open again.',
      },
    ],
  },
  {
    version: '0.17.0',
    notes: [
      {
        text: 'Sounds play: the Timeline, dragging the playhead, Play All Scenes, the Library preview and buttons with Enable Simple Buttons play the sound as set on the keyframe (Event, Start, Stop, Stream, Repeat and Loop), and Control > Mute Sounds turns it off.',
      },
      {
        text: 'Sound effects: the Effect list in Properties > Sound works (one channel alone, fades from side to side or in volume, and Custom), and so does the Edit Envelope window, with volume points for each channel, In and Out points, zoom, seconds or frames, and playback.',
      },
      {
        text: 'SWF files and Test Movie have sound: Publish Settings > Set... chooses the Audio stream and Audio event compression (MP3, ADPCM, Raw or Disable), and Override sound settings makes them win over each sound. Speech is written as ADPCM, with a line in the Output panel.',
      },
      {
        text: 'Export HTML Canvas has sound: with Include sound, the sounds of keyframes, movie clips and buttons go inside the page (Event, Start, Stop and Stream, Repeat, Loop and the envelope) and start at the first click or key. Stream sounds do not follow the movie if the page stops or falls behind.',
      },
      {
        text: 'Slide presentations have sound in the exported page and in Test Movie: the sounds of a slide start when it appears and stop when it leaves. For a continuous sound, put it on frame 1 of the presentation screen with Sync set to Event and Loop, or on a parent screen to play while one of its slides is in view.',
      },
      {
        text: 'MP4 and WebM videos carry the sound of the document (AAC and Opus): the export window has a Sound format list (Disable, 44kHz Mono, 44kHz Stereo), and export_movie in MCP takes a sound option. Without an AAC encoder the MP4 is written without sound, with a line in the Output panel.',
      },
      {
        text: 'A selection that covers several layers works with Group, Ungroup, Break Apart, W and H in Properties, Modify > Arrange, Modify > Transform, Modify > Combine Objects and Alt+drag to copy, each as one Undo step.',
      },
      {
        text: 'Strokes can use a bitmap: the stroke box of the Color panel has the Bitmap type, for the selected stroke and for the next ones drawn, and NFL and FLA files and the exports that keep bitmap fills keep it.',
      },
      {
        text: 'The Eyedropper with a selection on the stage repaints the selection with what it picks: bitmap, solid color, gradient, stroke or alpha.',
      },
      {
        text: 'Properties with two or more items selected in the Library opens one window for all of them (bitmaps, sounds, symbols or mixed), and OK applies the checked fields to every item.',
      },
      {
        text: 'FLA files with embedded video open with the video in the Library and its place on the stage as a box without the picture, and saving NFL or FLA files keeps the video whole.',
      },
      {
        text: 'FLA documents in the previous file format that lost a frame because of a text field, or did not open because a page had more than 32,766 objects, now open whole.',
      },
    ],
  },
  {
    version: '0.16.0',
    notes: [
      {
        text: 'Sounds on keyframes: Properties > Sound picks the sound, the Sync (Event, Start, Stop, Stream) and Repeat or Loop, and dragging a sound from the Library onto the stage puts it on the current keyframe. The Timeline draws the waveform, and FLA and NFL files and MCP keep the sound of each keyframe. Sounds are not played yet.',
      },
      {
        text: 'Hold the middle mouse button over the stage or the pasteboard and drag to move the view with any tool, like holding the Space bar.',
      },
    ],
  },
  {
    version: '0.15.0',
    notes: [
      {
        text: 'Hatch fills, with "Enable Flush specific options": Convert to Symbol has a Hatch type, and the Color panel a Hatch fill type with eight ready-made patterns (Diagonal, Diagonal Reverse, Crosshatch, Horizontal, Vertical, Grid, Dots, Brick) and the Hatch symbols of the Library. The Gradient Transform tool moves, scales and rotates them.',
      },
      {
        text: 'Hatch fills become shapes when saving FLA files and exporting SWF, SVG, PDF, DXF and HTML Canvas, cut to each region without seams. A hatch too complex to convert stays empty, with a line in the Output panel, instead of slowing Flush down.',
      },
      {
        text: 'New Document and the Start Page create a Flush Slide Presentation, and the Screen Outline inserts, nests, deletes, renames and drags screens, with a context menu and Undo.',
      },
      {
        text: 'Export HTML Canvas of a presentation writes a page to present it: Right, Left and Space change slides and, with the Flush options, also a click, Home, End, full screen and the slide number.',
      },
      {
        text: 'Test Movie of a presentation opens it on the first slide, with F or Ctrl+F for full screen; Ctrl+Alt+Enter tests the current screen alone.',
      },
      {
        text: 'Command line: flush drawing.nfl --set name=value --export drawing.png exports a drawing without opening a window, replacing {{name}} markers and Dynamic or Input text fields by instance name (also --params and --frame; bin\\flush.cmd in the Windows zip).',
      },
      {
        text: 'MCP: load_font and list_fonts use a font file (.ttf, .otf, .ttc, .otc) without installing it.',
      },
      {
        text: 'Modify > Break Apart (Ctrl+B) on a bitmap turns it into a shape filled with the bitmap, and SWF files keep the bitmap fill.',
      },
      {
        text: 'The Eyedropper on a bitmap fill picks the bitmap: the Paint Bucket then paints with it, with Lock Fill following the source.',
      },
      {
        text: 'Dragging a bitmap from the Library, by its row or its preview, places an instance centered on the mouse, on top and selected; several items are placed together.',
      },
      {
        text: 'Images exported from screen documents are sampled like the stage, also through filters and cached Movie Clips.',
      },
      {
        text: 'Bitmap Properties and Sound Properties open at full size, with the buttons in a column on the right and nothing cut off.',
      },
    ],
  },
  {
    version: '0.14.0',
    notes: [
      {
        text: 'DXF import also reads blocks: each block becomes a Graphic in the Library and each insert an instance with its base point, scale, rotation and extrusion, including nested blocks, arrays, dimensions, leaders and attribute text.',
      },
      {
        text: 'File > Export > Export Image saves the current frame as an AutoCAD DXF drawing: fills and strokes as polylines, curves flattened, gradients in bands, text as text entities and colors from the AutoCAD palette.',
      },
      {
        text: 'Bitmaps without smoothing are sampled pixel for pixel on the stage at 100% and in exported images, scaled down or up, also inside groups, screens and Movie Clips with filters.',
      },
      {
        text: 'Symbol fonts (Symbol, Wingdings, Webdings, Marlett) work in text fields next to other fonts: on the stage, in exported images, in FLA files and in the published SWF, where their characters are embedded as outlines.',
      },
      {
        text: 'In a text field that grows with its text, changing the font, style, size or letter spacing of part of the text resizes the box to the whole text at once, and Undo restores both together.',
      },
      {
        text: 'The Text tool also works on the gray pasteboard around the stage, and text over the pasteboard or being dragged shows only its letters, without a white box.',
      },
      {
        text: 'The Color panel has the Bitmap type: an Import... button and the list of the Library bitmaps. The chosen bitmap fills the selection, the Paint Bucket, Brush and Rectangle tile it, and the Gradient Transform tool moves, scales, rotates and skews it.',
      },
      {
        text: 'Match Contents and Export Image with Minimum image area include text fields, and filters on text and Movie Clips widen the image to fit them.',
      },
      {
        text: 'Entering and leaving a symbol edited in place shows a short animation of a dotted rectangle between the instance and the view.',
      },
      {
        text: 'The Free Transform arrow cursor follows the box at any proportion, rotation or skew, and switching tools with a keyboard shortcut changes the cursor at once, without moving the mouse.',
      },
      {
        text: 'Clicking the fill of a shape with a stroke highlights only the fill, and the stroke stays drawn on top.',
      },
      {
        text: 'Interface icons have depth and contrast and stay sharp on the pixel grid, several of them were redrawn, panel tabs have separators and every slider has a ruby thumb.',
      },
      {
        text: 'The application bar has a DARK / LIGHT / SYSTEM theme switcher, which Preferences > Flush can hide, and the workspace button grows with the name of the workspace.',
      },
      {
        text: 'Publish Settings uses the Flush name for the format, the player versions and Publish Preview; with "Hide features unavailable in Flush" on, only the players Flush can publish are listed.',
      },
      {
        text: 'Preferences > Flush > "Stroke hinting on by default" starts the Line, Rectangle, Oval, Pencil, Pen and Ink Bottle tools with stroke hinting on.',
      },
    ],
  },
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
    text: 'Export HTML Canvas writes a single .html file with the movie, its sounds and its player.',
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
  {
    id: 'hatch',
    title: 'Hatch fills',
    text: 'Hatch symbols and eight ready-made hatch patterns as fills, converted to shapes on export. Preferences > Enable Flush specific options.',
  },
  {
    id: 'command-line',
    title: 'Command line export',
    text: 'flush drawing.nfl --set name=value --export drawing.png exports without a window, replacing text by parameter.',
  },
  {
    id: 'middle-button-hand',
    title: 'Hand with the middle mouse button',
    text: 'Hold the middle mouse button over the stage and drag to move the view with any tool, like holding the Space bar.',
  },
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
