import { JsonSchema, ToolArgs, ToolCallLog } from '../tools/types';

export type InputKind = 'category' | 'url' | 'keyword';

export interface ParsedInput {
  raw: string;
  kind: InputKind;
  value: string;
  rejectedReason?: string;
}

export interface CompetitorRef {
  product_id: string;
  name: string;
  price: number;
  notable: string;
}

export interface Recommendation {
  headline: string;
  target_product_id: string | null;
  target_product_name: string;
  category: string;
  summary: string;
  pros: string[];
  cons: string[];
  best_for: string[];
  competitors: CompetitorRef[];
  price_note: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface AgentResult {
  input: ParsedInput;
  recommendation: Recommendation | null;
  quality: {
    passed: boolean;
    issues: Array<{ code: string; message: string; severity: 'error' | 'warning' }>;
  } | null;
  tool_calls: ToolCallLog[];
  refused: boolean;
  refusal_reason: string | null;
  duration_ms: number;
}

// --- LLM provider abstraction ---------------------------------------------

export interface LLMToolSchema {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: ToolArgs;
}

export type LLMMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: LLMToolCall[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface LLMResponse {
  content: string | null;
  toolCalls: LLMToolCall[];
}

export interface LLMRequest {
  model: string;
  messages: LLMMessage[];
  tools?: LLMToolSchema[];
  maxTokens?: number;
  responseFormat?: 'text' | 'json_object';
}

export interface LLMProvider {
  complete(request: LLMRequest): Promise<LLMResponse>;
}
