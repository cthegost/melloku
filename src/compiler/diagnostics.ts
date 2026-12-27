export type Location = { file: string; line: number; column: number };
export class VibeError extends Error {
  constructor(public readonly location: Location, message: string) { super(`${location.file}:${location.line}:${location.column}: ${message}`); this.name = 'VibeError'; }
}
