/**
 * Selbsttest der Scan-Pipeline – nur im Entwicklungsmodus geladen.
 *
 * Erzeugt synthetische "Fotos" von Vokabellisten (inkl. Schräglage, Schatten und
 * Rauschen), schickt sie durch die komplette Kette
 * Bildaufbereitung -> OCR -> Parser und vergleicht das Ergebnis mit der Vorgabe.
 *
 * Aufruf in der Browser-Konsole:  await __vocascanSelfTest()
 */
import { prepareImage } from '../ocr/imagePrep';
import { recognize } from '../ocr/recognize';
import { parseVocabulary } from '../ocr/parser';

type Layout = 'columns' | 'columnsJitter' | 'dash' | 'alternating';

interface Fixture {
  name: string;
  layout: Layout;
  pairs: [string, string][];
  /** Grad Schräglage, die ins Testbild eingebaut wird. */
  skew: number;
  /** Ungleichmäßige Beleuchtung simulieren. */
  shadow: boolean;
}

const FIXTURES: Fixture[] = [
  {
    name: 'Zwei Spalten (Tabelle), leicht schräg',
    layout: 'columns',
    skew: 2.5,
    shadow: true,
    pairs: [
      ['house', 'Haus'],
      ['car', 'Auto'],
      ['dog', 'Hund'],
      ['cat', 'Katze'],
      ['to eat', 'essen'],
      ['to sleep', 'schlafen'],
      ['environment', 'Umwelt'],
      ['knowledge', 'Wissen'],
    ],
  },
  {
    name: 'Gedankenstrich-Liste mit Nummerierung',
    layout: 'dash',
    skew: -1.5,
    shadow: false,
    pairs: [
      ['house', 'casa'],
      ['car', 'coche'],
      ['dog', 'perro'],
      ['cat', 'gato'],
      ['to eat', 'comer'],
      ['to sleep', 'dormir'],
    ],
  },
  {
    name: 'Zwei Spalten, versetzte Zeilen (Heftseite)',
    layout: 'columnsJitter',
    skew: -3,
    shadow: true,
    pairs: [
      ['la maison', 'das Haus'],
      ['la voiture', 'das Auto'],
      ['le chien', 'der Hund'],
      ['manger', 'essen'],
      ['dormir', 'schlafen'],
      ['travailler', 'arbeiten'],
    ],
  },
  {
    name: 'Abwechselnde Zeilen',
    layout: 'alternating',
    skew: 0,
    shadow: false,
    pairs: [
      ['to go', 'gehen'],
      ['to have', 'haben'],
      ['to make', 'machen'],
      ['to see', 'sehen'],
    ],
  },
];

/** Zeichnet ein realistisch "fotografiertes" Blatt auf ein Canvas. */
function renderFixture(fixture: Fixture): HTMLCanvasElement {
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f7f5f0';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((fixture.skew * Math.PI) / 180);
  ctx.translate(-width / 2, -height / 2);

  ctx.fillStyle = '#141414';
  ctx.textBaseline = 'top';

  let y = 220;
  const lineHeight = 84;

  if (fixture.layout === 'columns') {
    ctx.font = 'bold 44px Georgia, serif';
    ctx.fillText('English', 180, 120);
    ctx.fillText('Deutsch', 700, 120);
    ctx.font = '46px Georgia, serif';
    for (const [term, translation] of fixture.pairs) {
      ctx.fillText(term, 180, y);
      ctx.fillText(translation, 700, y);
      y += lineHeight;
    }
  } else if (fixture.layout === 'columnsJitter') {
    // Zwei Spalten, aber die Zellen sitzen nicht exakt auf einer Höhe –
    // so sieht eine handgeschriebene Heftseite aus.
    ctx.font = '46px Georgia, serif';
    fixture.pairs.forEach(([term, translation], i) => {
      const jitter = ((i % 3) - 1) * 12;
      ctx.fillText(term, 160, y);
      ctx.fillText(translation, 680, y + jitter);
      y += lineHeight;
    });
  } else if (fixture.layout === 'dash') {
    ctx.font = '46px Georgia, serif';
    fixture.pairs.forEach(([term, translation], i) => {
      ctx.fillText(`${i + 1}. ${term} – ${translation}`, 180, y);
      y += lineHeight;
    });
  } else {
    ctx.font = '46px Georgia, serif';
    for (const [term, translation] of fixture.pairs) {
      ctx.fillText(term, 180, y);
      ctx.fillText(translation, 180, y + 60);
      y += lineHeight * 2;
    }
  }
  ctx.restore();

  // Ungleichmäßige Beleuchtung / Schatten am Rand
  if (fixture.shadow) {
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  // Leichtes Sensorrauschen
  const image = ctx.getImageData(0, 0, width, height);
  for (let i = 0; i < image.data.length; i += 4) {
    const noise = (Math.random() - 0.5) * 14;
    image.data[i] += noise;
    image.data[i + 1] += noise;
    image.data[i + 2] += noise;
  }
  ctx.putImageData(image, 0, 0);

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('toBlob fehlgeschlagen'))),
      'image/jpeg',
      0.9,
    );
  });
}

export interface SelfTestReport {
  fixture: string;
  method: string;
  expected: number;
  found: number;
  exactMatches: number;
  srcLang: string;
  dstLang: string;
  entries: { term: string; translation: string; ok: boolean }[];
  warnings: string[];
  qualityWarnings: string[];
  skewDetected: number;
  durationMs: number;
}

export async function runSelfTest(langs = ['deu', 'eng']): Promise<SelfTestReport[]> {
  const reports: SelfTestReport[] = [];

  for (const fixture of FIXTURES) {
    const started = performance.now();
    const blob = await canvasToBlob(renderFixture(fixture));
    const prepared = await prepareImage(blob);
    const ocr = await recognize(prepared.canvas, langs);
    const result = parseVocabulary(ocr);

    const expectedMap = new Map(
      fixture.pairs.map(([t, tr]) => [t.toLowerCase(), tr.toLowerCase()]),
    );
    const entries = result.entries.map((e) => ({
      term: e.term,
      translation: e.translation,
      ok: expectedMap.get(e.term.toLowerCase()) === e.translation.toLowerCase(),
    }));

    reports.push({
      fixture: fixture.name,
      method: result.method,
      expected: fixture.pairs.length,
      found: result.entries.length,
      exactMatches: entries.filter((e) => e.ok).length,
      srcLang: result.srcLang,
      dstLang: result.dstLang,
      entries,
      warnings: result.warnings,
      qualityWarnings: prepared.quality.warnings,
      skewDetected: Number(prepared.quality.skewDeg.toFixed(2)),
      durationMs: Math.round(performance.now() - started),
    });
  }

  return reports;
}

/** Rohdaten eines einzelnen Testfalls – zum Debuggen der Layout-Erkennung. */
export async function debugFixture(index: number, langs = ['deu', 'eng']) {
  const fixture = FIXTURES[index];
  const blob = await canvasToBlob(renderFixture(fixture));
  const prepared = await prepareImage(blob);
  const ocr = await recognize(prepared.canvas, langs);
  return {
    fixture: fixture.name,
    pageWidth: ocr.pageWidth,
    lines: ocr.lines.map((l) => ({
      text: l.text,
      x0: Math.round(l.bbox.x0),
      x1: Math.round(l.bbox.x1),
      y0: Math.round(l.bbox.y0),
      y1: Math.round(l.bbox.y1),
      words: l.words.length,
    })),
    parsed: parseVocabulary(ocr),
  };
}

/** Legt ein Beispiel-Lernset an, um die Lernmodi ohne Foto testen zu können. */
export async function seedDemoSet(): Promise<string> {
  const { createSetFromEntries } = await import('../lib/store');
  const { uid } = await import('../lib/util');
  const pairs: [string, string][] = [
    ['house', 'Haus'],
    ['car', 'Auto'],
    ['dog', 'Hund'],
    ['cat', 'Katze'],
    ['to eat', 'essen'],
    ['to sleep', 'schlafen'],
    ['environment', 'Umwelt'],
    ['knowledge', 'Wissen'],
  ];
  const set = await createSetFromEntries({
    name: 'Demo: Englisch Kapitel 5',
    srcLang: 'en',
    dstLang: 'de',
    entries: pairs.map(([term, translation]) => ({
      id: uid('e'),
      term,
      translation,
      confidence: 1,
      needsReview: false,
      source: 'columns' as const,
    })),
  });
  return set.id;
}

declare global {
  interface Window {
    __vocascanSelfTest?: typeof runSelfTest;
    __vocascanDebug?: typeof debugFixture;
    __vocascanSeed?: typeof seedDemoSet;
  }
}

export function installSelfTest(): void {
  window.__vocascanSelfTest = runSelfTest;
  window.__vocascanDebug = debugFixture;
  window.__vocascanSeed = seedDemoSet;
  // eslint-disable-next-line no-console
  console.info('[VocaScan] Selbsttest verfügbar: await __vocascanSelfTest()');
}
