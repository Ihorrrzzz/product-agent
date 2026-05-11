import { LLMProvider, LLMRequest, LLMResponse, LLMToolCall } from '../../src/agent/types';

export class FakeLLM implements LLMProvider {
  public readonly seen: LLMRequest[] = [];
  private readonly queue: LLMResponse[] = [];

  enqueueText(content: string): this {
    this.queue.push({ content, toolCalls: [] });
    return this;
  }

  enqueueToolCalls(calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>): this {
    const toolCalls: LLMToolCall[] = calls.map((c) => ({
      id: c.id,
      name: c.name,
      arguments: c.arguments,
    }));
    this.queue.push({ content: null, toolCalls });
    return this;
  }

  enqueueError(err: Error): this {
    // Mark with a tag so complete() throws when it reaches this slot.
    this.queue.push({ content: '__ERROR__', toolCalls: [], ...(err as unknown as object) });
    (this.queue[this.queue.length - 1] as { __error?: Error }).__error = err;
    return this;
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    this.seen.push(request);
    const next = this.queue.shift();
    if (!next) throw new Error('FakeLLM: queue exhausted');
    const maybe = next as LLMResponse & { __error?: Error };
    if (maybe.__error) throw maybe.__error;
    return next;
  }
}
