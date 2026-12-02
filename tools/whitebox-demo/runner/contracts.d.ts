export interface SourceCoverage {
  schemaVersion: 1;
  caseId: string;
  sourcePath: string;
  sourceHash: string;
  /** Original lines with generated-code mappings. Missing data is unknown. */
  lines: Array<{ line: number; hits: number }>;
  /** V8/Istanbul ranges, not complete source-language condition coverage. */
  branches: Array<{ id: string; line: number; hits: number; collector: string }>;
}

export interface TestStep {
  title: string;
  category: string;
  duration: number;
  location?: { file: string; line: number; column?: number };
  error?: { message?: string; stack?: string };
  steps: TestStep[];
}

export interface AutomaticTestResult {
  title: string;
  status: string;
  duration: number | null;
  errors: Array<{ message?: string; stack?: string }>;
  steps: TestStep[];
}
