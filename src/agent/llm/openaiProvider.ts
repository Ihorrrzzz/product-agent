import OpenAI from 'openai';
import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import { LLMMessage, LLMProvider, LLMRequest, LLMResponse, LLMToolCall } from '../types';
import { ToolArgs } from '../../tools/types';

export class OpenAIError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryable: boolean = false,
  ) {
    super(message);
    this.name = 'OpenAIError';
  }
}

function toOpenAIMessages(messages: LLMMessage[]): ChatCompletionMessageParam[] {
  return messages.map((m): ChatCompletionMessageParam => {
    if (m.role === 'system') return { role: 'system', content: m.content };
    if (m.role === 'user') return { role: 'user', content: m.content };
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.tool_call_id, content: m.content };
    }
    return {
      role: 'assistant',
      content: m.content,
      tool_calls: m.tool_calls?.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
      })),
    };
  });
}

function toOpenAITools(tools: LLMRequest['tools']): ChatCompletionTool[] | undefined {
  if (!tools) return undefined;
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters as Record<string, unknown>,
    },
  }));
}

function safeParseArgs(raw: string | undefined): ToolArgs {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ToolArgs;
    }
    return {};
  } catch {
    return {};
  }
}

export class OpenAIProvider implements LLMProvider {
  private readonly client: OpenAI;

  constructor(apiKey?: string, baseClient?: OpenAI) {
    if (baseClient) {
      this.client = baseClient;
    } else {
      this.client = new OpenAI({ apiKey });
    }
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    try {
      const response = await this.client.chat.completions.create({
        model: request.model,
        messages: toOpenAIMessages(request.messages),
        tools: toOpenAITools(request.tools),
        max_tokens: request.maxTokens,
        response_format:
          request.responseFormat === 'json_object' ? { type: 'json_object' } : undefined,
      });

      const choice = response.choices?.[0];
      if (!choice) {
        throw new OpenAIError('OpenAI returned no choices', undefined, false);
      }
      const msg = choice.message;
      const toolCalls: LLMToolCall[] = (msg.tool_calls ?? []).map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        arguments: safeParseArgs(tc.function.arguments),
      }));
      return { content: msg.content ?? null, toolCalls };
    } catch (err) {
      if (err instanceof OpenAIError) throw err;
      const e = err as { status?: number; message?: string };
      const status = typeof e.status === 'number' ? e.status : undefined;
      const retryable =
        status === undefined ||
        status === 408 ||
        status === 409 ||
        status === 429 ||
        (status >= 500 && status < 600);
      throw new OpenAIError(e.message ?? 'OpenAI request failed', status, retryable);
    }
  }
}
