export type Location = { file: string; line: number; column: number };
export type DiagnosticCode = 'MK_SOURCE' | 'MK_UNKNOWN_NAME' | 'MK_TYPE' | 'MK_IMPORT';
export class VibeError extends Error {
  constructor(public readonly location: Location, public readonly detail: string, public readonly code: DiagnosticCode = 'MK_SOURCE') { super(`${location.file}:${location.line}:${location.column}: ${detail}`); this.name = 'VibeError'; }
}
