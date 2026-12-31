/**
 * A stretch of source text, as cnx reports it: lines count from 1, columns
 * from 0, and the end is the first position past the stretch.
 */
export interface ISourceSpan {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}
