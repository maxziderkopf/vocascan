/**
 * Optionale KI-Unterstützung über die Claude API (Anthropic).
 *
 * WICHTIG – Datenschutz & Kosten:
 *   - Standardmäßig AUS. Ohne API-Schlüssel passiert hier gar nichts.
 *   - Nur wenn der Nutzer sie einschaltet, wird das (bereits lokal erkannte)
 *     Bild an die Claude API gesendet. Anthropic speichert Bilder nicht
 *     dauerhaft für Training; die Anfrage kostet Geld nach Tokenpreis.
 *   - Der API-Schlüssel liegt ausschließlich lokal im Browser des Nutzers.
 *
 * Aufgabe der KI: NICHT Vokabeln erfinden, sondern den bereits erkannten Text
 * korrekt in Paare gliedern. Das Prompt macht das explizit; Einträge, die die
 * KI nicht sicher zuordnen kann, markiert sie selbst als unsicher.
 */
import type { DraftEntry, LangCode, OcrResult, ParseResult } from '../types';
import { uid } from '../lib/util';

/**
 * Modelle, die in den Einstellungen zur Wahl stehen.
 *
 * `modern` unterscheidet die Anfrageform: Nur die aktuellen Modelle kennen
 * adaptives Denken, die Effort-Steuerung und serverseitige Ausweichmodelle.
 * Bei Haiku 4.5 würden diese Felder die Anfrage scheitern lassen.
 */
export const AI_MODELS = [
  {
    id: 'claude-opus-5',
    label: 'Claude Opus 5 – beste Erkennung',
    hint: '$5 / $25 pro 1 Mio. Token · ca. 4–5 Cent pro Scan',
    modern: true,
    fallbacks: true,
  },
  {
    id: 'claude-sonnet-5',
    label: 'Claude Sonnet 5 – günstiger, sehr gut',
    hint: '$3 / $15 pro 1 Mio. Token · ca. 2–3 Cent pro Scan',
    modern: true,
    fallbacks: false,
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5 – am günstigsten',
    hint: '$1 / $5 pro 1 Mio. Token · ca. 1 Cent pro Scan',
    modern: false,
    fallbacks: false,
  },
] as const;

const SYSTEM_PROMPT = `Du strukturierst fotografierte Vokabellisten für eine Lern-App.

Deine Aufgabe: Aus dem Foto und dem bereits per OCR erkannten Rohtext eine saubere Liste von Vokabelpaaren bilden.

Regeln:
- Übernimm die Wörter EXAKT so, wie sie auf dem Blatt stehen. Übersetze nichts selbst, ergänze nichts, korrigiere keine Rechtschreibung des Originals.
- Korrigiere nur eindeutige OCR-Lesefehler (z. B. "rn" statt "m", "0" statt "o"), wenn das Foto es klar belegt.
- Artikel ("der Hund", "el perro") und Mehrwortausdrücke ("to look forward to") gehören vollständig zum jeweiligen Feld.
- Grammatikangaben wie "(f.)", "(pl.)", "(unregelmäßig)" gehören in das Feld "note", nicht in term/translation.
- Überschriften, Seitenzahlen, Kapitelangaben und Nummerierungen sind KEINE Vokabeln.
- Wenn du bei einem Paar unsicher bist, setze "uncertain": true und beschreibe kurz warum. Erfinde niemals eine Übersetzung, um eine Lücke zu füllen.
- "sourceLanguage" ist die Sprache der linken Spalte (Feld "term"), "targetLanguage" die der rechten (Feld "translation"). Nutze ISO-Codes: de, en, es, fr, it, la, pt, nl.`;

const SCHEMA = {
  type: 'object',
  properties: {
    sourceLanguage: { type: 'string', enum: ['de', 'en', 'es', 'fr', 'it', 'la', 'pt', 'nl'] },
    targetLanguage: { type: 'string', enum: ['de', 'en', 'es', 'fr', 'it', 'la', 'pt', 'nl'] },
    entries: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          translation: { type: 'string' },
          note: { type: 'string' },
          uncertain: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['term', 'translation', 'uncertain'],
        additionalProperties: false,
      },
    },
  },
  required: ['sourceLanguage', 'targetLanguage', 'entries'],
  additionalProperties: false,
} as const;

interface AiEntry {
  term: string;
  translation: string;
  note?: string;
  uncertain: boolean;
  reason?: string;
}

interface AiResponse {
  sourceLanguage: LangCode;
  targetLanguage: LangCode;
  entries: AiEntry[];
}

/** Canvas -> base64-JPEG (ohne data:-Präfix), auf API-freundliche Größe begrenzt. */
function canvasToBase64Jpeg(canvas: HTMLCanvasElement, maxEdge = 1600): { data: string; mediaType: 'image/jpeg' } {
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  let source = canvas;
  if (scale < 1) {
    const small = document.createElement('canvas');
    small.width = Math.round(canvas.width * scale);
    small.height = Math.round(canvas.height * scale);
    const ctx = small.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 0, 0, small.width, small.height);
      source = small;
    }
  }
  const url = source.toDataURL('image/jpeg', 0.85);
  return { data: url.slice(url.indexOf(',') + 1), mediaType: 'image/jpeg' };
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'network' | 'refusal' | 'quota' | 'unknown' = 'unknown',
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/**
 * Strukturiert das Scan-Ergebnis mit Claude.
 * Wirft AiError; der Aufrufer fällt dann auf das lokale Ergebnis zurück.
 */
export async function structureWithAi(options: {
  apiKey: string;
  model: string;
  image: HTMLCanvasElement;
  ocr: OcrResult;
}): Promise<ParseResult> {
  const { apiKey, model, image, ocr } = options;
  if (!apiKey.trim()) throw new AiError('Kein API-Schlüssel hinterlegt.', 'auth');
  if (!navigator.onLine) throw new AiError('Keine Internetverbindung.', 'network');

  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({
    apiKey,
    // Der Schlüssel gehört dem Nutzer und bleibt auf seinem Gerät – deshalb ist
    // der direkte Aufruf aus dem Browser hier vertretbar (siehe README).
    dangerouslyAllowBrowser: true,
    maxRetries: 1,
  });

  const image64 = canvasToBase64Jpeg(image);
  const rawText = ocr.rawText.slice(0, 6000);

  const profile = AI_MODELS.find((m) => m.id === model);
  const messages = [
    {
      role: 'user' as const,
      content: [
        {
          type: 'image' as const,
          source: { type: 'base64' as const, media_type: image64.mediaType, data: image64.data },
        },
        {
          type: 'text' as const,
          text:
            `Hier ist das Foto der Vokabelliste und der lokal per OCR erkannte Rohtext.\n\n` +
            `--- OCR-Rohtext ---\n${rawText}\n--- Ende ---\n\n` +
            `Gib die Vokabelpaare im vorgegebenen JSON-Format zurück.`,
        },
      ],
    },
  ];

  // Grundanfrage, die jedes unterstützte Modell versteht.
  const request: Record<string, unknown> = {
    model,
    max_tokens: 8000,
    system: SYSTEM_PROMPT,
    output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    messages,
  };

  if (profile?.modern) {
    // Adaptives Denken und Effort gibt es erst ab den aktuellen Modellen.
    request.thinking = { type: 'adaptive' };
    (request.output_config as Record<string, unknown>).effort = 'medium';
  }
  if (profile?.fallbacks) {
    // Lehnen die Sicherheitsfilter das Bild ab, übernimmt automatisch ein
    // Ausweichmodell, statt dass der Scan komplett scheitert.
    request.betas = ['server-side-fallback-2026-07-01'];
    request.fallbacks = 'default';
  }

  let response;
  try {
    response = profile?.fallbacks
      ? await client.beta.messages.create(request as never)
      : await client.messages.create(request as never);
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) throw new AiError('API-Schlüssel ungültig.', 'auth');
    if (status === 429) throw new AiError('API-Limit erreicht. Später erneut versuchen.', 'quota');
    if (status === undefined) throw new AiError('Die Claude API ist nicht erreichbar.', 'network');
    throw new AiError((err as Error).message || 'Unbekannter Fehler der Claude API.', 'unknown');
  }

  const message = response as unknown as {
    stop_reason?: string;
    content: Array<{ type: string; text?: string }>;
  };

  if (message.stop_reason === 'refusal') {
    throw new AiError('Die KI hat die Verarbeitung dieses Bildes abgelehnt.', 'refusal');
  }

  const textBlock = message.content.find((b) => b.type === 'text' && typeof b.text === 'string');
  if (!textBlock?.text) throw new AiError('Leere Antwort der Claude API.', 'unknown');

  let parsed: AiResponse;
  try {
    parsed = JSON.parse(textBlock.text) as AiResponse;
  } catch {
    throw new AiError('Antwort der Claude API war kein gültiges JSON.', 'unknown');
  }

  const entries: DraftEntry[] = (parsed.entries ?? [])
    .filter((e) => e.term?.trim() && e.translation?.trim())
    .map((e) => ({
      id: uid('e'),
      term: e.term.trim(),
      translation: e.translation.trim(),
      note: e.note?.trim() || undefined,
      confidence: e.uncertain ? 0.5 : 0.95,
      needsReview: Boolean(e.uncertain),
      reviewReason: e.uncertain ? e.reason || 'Von der KI als unsicher markiert' : undefined,
      source: 'ai',
    }));

  const warnings: string[] = [];
  const unsure = entries.filter((e) => e.needsReview).length;
  if (unsure > 0) {
    warnings.push(
      `${unsure} von ${entries.length} Einträgen konnten nicht eindeutig erkannt werden. Bitte überprüfe diese Einträge.`,
    );
  }
  if (entries.length === 0) warnings.push('Die KI hat keine Vokabelpaare gefunden.');

  return {
    entries,
    method: 'ai',
    srcLang: parsed.sourceLanguage ?? 'unknown',
    dstLang: parsed.targetLanguage ?? 'unknown',
    ignoredLines: [],
    warnings,
  };
}
