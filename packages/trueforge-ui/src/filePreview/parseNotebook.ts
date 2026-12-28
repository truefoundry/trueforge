import { z } from 'zod';

/** Notebook text can be one string or a list of lines that already end in newlines. */
const MultilineTextSchema = z
  .union([z.string(), z.array(z.string())])
  .transform(value => (typeof value === 'string' ? value : value.join('')));

// Values are strings, string lists, or JSON for viewers we do not render, so keep them unknown until read.
const MimeBundleSchema = z.record(z.string(), z.unknown());

const StreamOutputSchema = z.object({
  output_type: z.literal('stream'),
  text: MultilineTextSchema,
});

const DisplayDataOutputSchema = z.object({
  output_type: z.literal('display_data'),
  data: MimeBundleSchema,
});

const ExecuteResultOutputSchema = z.object({
  output_type: z.literal('execute_result'),
  data: MimeBundleSchema,
});

const ErrorOutputSchema = z.object({
  output_type: z.literal('error'),
  ename: z.string(),
  evalue: z.string(),
  traceback: z.array(z.string()).default([]),
});

const OutputSchema = z.discriminatedUnion('output_type', [
  StreamOutputSchema,
  DisplayDataOutputSchema,
  ExecuteResultOutputSchema,
  ErrorOutputSchema,
]);

const MarkdownCellSchema = z.object({ cell_type: z.literal('markdown'), source: MultilineTextSchema });
const RawCellSchema = z.object({ cell_type: z.literal('raw'), source: MultilineTextSchema });
const CodeCellSchema = z.object({
  cell_type: z.literal('code'),
  source: MultilineTextSchema,
  execution_count: z.number().nullable().optional(),
  outputs: z.array(OutputSchema).default([]),
});

const CellSchema = z.discriminatedUnion('cell_type', [MarkdownCellSchema, RawCellSchema, CodeCellSchema]);

const NotebookSchema = z.object({
  nbformat: z.literal(4),
  cells: z.array(CellSchema),
  metadata: z
    .object({
      language_info: z.object({ name: z.string() }).optional(),
      kernelspec: z.object({ language: z.string().optional() }).optional(),
    })
    .optional(),
});

export type NotebookOutput = z.infer<typeof OutputSchema>;
export type NotebookCell = z.infer<typeof CellSchema>;
export type Notebook = z.infer<typeof NotebookSchema>;

/** Parses the nbformat 4 subset the preview renders. Returns null for anything else (older formats, malformed files). */
export function parseNotebook(text: string): Notebook | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const result = NotebookSchema.safeParse(json);
  return result.success ? result.data : null;
}

export function notebookLanguage(notebook: Notebook): string | undefined {
  return notebook.metadata?.language_info?.name ?? notebook.metadata?.kernelspec?.language;
}

const ESCAPE = String.fromCharCode(27);
// Matches CSI sequences such as colors (`ESC[31m`) and cursor moves.
const ANSI_SEQUENCE = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

/** Tracebacks arrive colored for a terminal; the preview shows plain text. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, '');
}

export type RichOutput =
  | { kind: 'html'; html: string }
  | { kind: 'image'; mimeType: 'image/png' | 'image/jpeg'; base64: string }
  | { kind: 'text'; text: string };

const BASE64_PATTERN = /^[A-Za-z0-9+/=]+$/;

function mimeText(data: Record<string, unknown>, mimeType: string): string | undefined {
  const parsed = MultilineTextSchema.safeParse(data[mimeType]);
  return parsed.success ? parsed.data : undefined;
}

function mimeImage(data: Record<string, unknown>, mimeType: 'image/png' | 'image/jpeg'): RichOutput | undefined {
  const base64 = mimeText(data, mimeType)?.replace(/\s/g, '');
  if (base64 == null || !BASE64_PATTERN.test(base64)) return undefined;
  return { kind: 'image', mimeType, base64 };
}

/**
 * Picks the richest representation the preview can show safely, like Jupyter does.
 * HTML that carries `<script>` cannot run in the preview frame, so a static fallback wins when there is one.
 */
export function pickRichOutput(data: Record<string, unknown>): RichOutput | undefined {
  const html = mimeText(data, 'text/html');
  const svg = mimeText(data, 'image/svg+xml');
  const png = mimeImage(data, 'image/png');
  const jpeg = mimeImage(data, 'image/jpeg');
  const plain = mimeText(data, 'text/plain');
  const staticFallback = svg != null || png != null || jpeg != null;

  if (html != null && !(staticFallback && /<script/i.test(html))) return { kind: 'html', html };
  if (svg != null) return { kind: 'html', html: svg };
  if (png != null) return png;
  if (jpeg != null) return jpeg;
  if (plain != null) return { kind: 'text', text: plain };
  if (html != null) return { kind: 'html', html };
  return undefined;
}
