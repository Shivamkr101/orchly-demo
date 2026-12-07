import type { PipeSource } from './pipe-source';

/** A parameter a pipe reads, merged over its nodes: first type and default seen, required if any node says so. */
export interface PipeParamInfo {
  name: string;
  /** Type function it is read with (`Date`, `Int32`, `Array(String)`), when it is ever typed. */
  type?: string;
  required: boolean;
  default?: string | number | boolean;
}

/** A compiled .pipe file, as stored in pipes.generated.ts. */
export interface PipeDefinition extends PipeSource {
  params: PipeParamInfo[];
  /** Datasources and pipes the nodes read (from the SQL with template blocks taken out). */
  reads: string[];
}
