/**
 * Sample answers a paid build can show in place of a workspace's own data. Nothing provides them in
 * the community edition: useSampleMode() is always false, sample() is never reached, and useSample()
 * returns undefined. An answer is named '<set>.<name>' and has the shape of the API it stands in for,
 * so callers trust it as they trust getJson.
 */
export interface SampleSource {
  /** React hook: whether pages show sample answers instead of the workspace's data. */
  useOn: () => boolean
  /** The same, read outside React. */
  isOn: () => boolean
  load: (name: string, args: unknown[]) => Promise<unknown>
  /** React hook: the answer once loaded, else undefined. */
  useValue: (name: string, args: unknown[]) => unknown
}

let source: SampleSource = {
  useOn: () => false,
  isOn: () => false,
  load: (name) => Promise.reject(new Error(`No sample answer named ${name}`)),
  useValue: () => undefined,
}

/** Set once from the paid browser entry point, before anything renders. */
export function provideSamples(provided: SampleSource): void {
  source = provided
}

export function useSampleMode(): boolean {
  return source.useOn()
}

export function isSampleMode(): boolean {
  return source.isOn()
}

export function sample<T>(name: string, ...args: unknown[]): Promise<T> {
  return source.load(name, args) as Promise<T>
}

export function useSample<T>(name: string, ...args: unknown[]): T | undefined {
  return source.useValue(name, args) as T | undefined
}
