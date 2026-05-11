export interface JsonSchema {
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  [key: string]: unknown;
}

export type ToolArgs = Record<string, unknown>;
export type ToolOutput = Record<string, unknown>;

export interface Tool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  handler: (args: ToolArgs) => Promise<ToolOutput>;
}

export interface ToolCallLog {
  tool: string;
  input: ToolArgs;
  output_summary: string;
  duration_ms: number;
  error?: boolean;
}
