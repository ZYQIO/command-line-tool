export type DocumentSnapshot = {
  uri: string;
  languageId: string;
  text: string;
};

export type CursorPosition = {
  line: number;
  character: number;
};

export type CompletionConfig = {
  endpoint: string;
  model: string;
  embedModel?: string;
  maxTokens: number;
  timeoutMs: number;
  maxConcurrent: number;
  enableIndex: boolean;
  indexCandidateLimit?: number;
  indexPrefixLength?: number;
  maxIndexFileSizeKB?: number;
  enableWebSearch?: boolean;
  webSearchEndpoint?: string;
  webSearchApiKey?: string;
  webSearchTopK?: number;
  webSearchTimeoutMs?: number;
};

export type CompletionRequestOptions = {
  useStreaming?: boolean;
  includeSemanticContext?: boolean;
  includeRecentEdits?: boolean;
  includeWebContext?: boolean;
};

export type CompletionRequest = {
  doc: DocumentSnapshot;
  cursor: CursorPosition;
  config: CompletionConfig;
  options?: CompletionRequestOptions;
};

export type CompletionDebugInfo = {
  prompt?: string;
  scene?: 'code' | 'comment' | 'string';
  retries?: number;
};

export type CompletionResult = {
  insertText: string | null;
  debug?: CompletionDebugInfo;
};

export type SearchRequest = {
  query: string;
  topK: number;
};

export type SearchResult = {
  file: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
};

