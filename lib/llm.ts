// Configurable server-side LLM provider (OpenAI-compatible Chat Completions streaming).
// Optional: when LLM_API_KEY is unset, the app runs 100% on each visitor's own AI account
// via TensorPass AI Connect ($0 server inference cost).

export interface ChatTurnMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function hasServerLlm(): boolean {
  return Boolean(process.env.LLM_API_KEY?.trim());
}

export async function streamServerChat(
  messages: ChatTurnMessage[],
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('No server LLM_API_KEY configured. Connect your own AI via TensorPass AI Wallet.');
  }
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.LLM_MODEL?.trim() || 'gpt-4o-mini';

  const upstream = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.2,
      messages,
    }),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    throw new Error(`LLM provider returned HTTP ${upstream.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload) as {
                choices?: { delta?: { content?: string | null } }[];
              };
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                controller.enqueue(encoder.encode(delta));
              }
            } catch {
              // Ignore malformed keepalive chunks.
            }
          }
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        reader.releaseLock();
      }
    },
  });
}
