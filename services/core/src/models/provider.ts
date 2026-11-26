// One request to one vendor. The vendor adapters implement this; hedged.ts turns one or two of
// them into a ModelPort.

export type Task = "judge" | "explain" | "suggest" | "translate" | "report" | "terms" | "misread";

export interface JsonSchema {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
}

export interface Completion {
  task: Task;
  /** The versioned prompt: the same for every call of a task. */
  instructions: string;
  /** What is stable within a session (the judge's context pack); empty for the other tasks. */
  context: string;
  /** What changes with every call. It carries what people said: never log it. */
  input: string;
  /** JSON Schema of the answer. Properties are listed in the order wanted. */
  schema: JsonSchema;
  /** MAX_OUTPUT_TOKENS when absent. */
  maxOutputTokens?: number;
}

export interface Usage {
  input_tokens?: number | undefined;
  output_tokens?: number | undefined;
  cache_read_tokens?: number | undefined;
  cache_write_tokens?: number | undefined;
}

export type Failure = "refused" | "truncated" | "invalid_output" | "http_error" | "network_error";

export type Reply =
  | { ok: true; text: string; usage: Usage; status: number }
  | { ok: false; failure: Failure; usage: Usage; status?: number };

export interface Provider {
  vendor: string;
  model: string;
  /** Rejects only when `signal` aborts. */
  complete(request: Completion, signal: AbortSignal): Promise<Reply>;
  /**
   * Plain text as it is written; returns the usage. Throws ModelStreamError when the answer
   * does not end well, and the abort error when `signal` aborts.
   */
  stream?(request: StreamRequest, signal: AbortSignal): AsyncGenerator<string, Usage>;
}

export interface Message {
  role: "user" | "assistant";
  text: string;
}

export interface StreamRequest {
  instructions: string;
  /** What is stable within a session. */
  context: string;
  /** Starts and ends with "user"; roles alternate. It carries what people said: never log it. */
  messages: Message[];
  maxOutputTokens?: number;
}

export type StreamFailure = Failure | "timeout";

/** Carries a code only: never text or a vendor's message. */
export class ModelStreamError extends Error {
  override name = "ModelStreamError";
  readonly failure: StreamFailure;
  readonly status: number | undefined;
  constructor(failure: StreamFailure, status?: number) {
    super(failure);
    this.failure = failure;
    this.status = status;
  }
}

export interface ProviderOptions {
  model: string;
  apiKey: string;
  /** For tests: a local imitation of the vendor. */
  baseUrl?: string;
}

/**
 * Room for the answer and, on models that cannot stop thinking, for the thinking: a smaller cap
 * would cut the answer off.
 */
export const MAX_OUTPUT_TOKENS = 1024;

type Json = Record<string, unknown>;

export function record(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

export function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export function count(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/**
 * POSTs JSON. A vendor's error body is never read: it can quote the request, and so what people
 * said. Redirects are refused so that the key and the text go nowhere else.
 */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<{ body: Json; status: number } | Extract<Reply, { ok: false }>> {
  let status: number | undefined;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
    });
    status = response.status;
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, failure: "http_error", status, usage: {} };
    }
    return { body: record(await response.json()), status };
  } catch (error) {
    if (signal.aborted) throw error;
    if (status === undefined) return { ok: false, failure: "network_error", usage: {} };
    return { ok: false, failure: "invalid_output", status, usage: {} };
  }
}

/** One server-sent event's data as JSON, or null for a line that is not one. */
function eventData(lines: string[]): Json | null {
  const data = lines.join("\n");
  if (!data || data === "[DONE]") return null;
  try {
    return record(JSON.parse(data));
  } catch {
    // The parser's message would quote the data.
    throw new ModelStreamError("invalid_output");
  }
}

/**
 * POSTs JSON and reads server-sent events, giving the `data` of each (the vendors repeat the
 * event's type inside it). The same rules as postJson. Leaving the loop ends the request.
 */
export async function* postSse(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): AsyncGenerator<Json> {
  const request = new AbortController();
  let status: number | undefined;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, request.signal]),
      redirect: "error",
    });
    status = response.status;
    if (!response.ok || !response.body) throw new ModelStreamError("http_error", status);
    const decoder = new TextDecoder();
    let buffer = "";
    let data: string[] = [];
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        if (line.startsWith("data:")) data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
        else if (line === "") {
          const event = eventData(data);
          data = [];
          if (event) yield event;
        }
      }
    }
  } catch (error) {
    if (signal.aborted || error instanceof ModelStreamError) throw error;
    throw new ModelStreamError("network_error", status);
  } finally {
    request.abort();
  }
}
