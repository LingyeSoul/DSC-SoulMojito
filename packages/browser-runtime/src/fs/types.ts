export interface FileStat {
  readonly size: number
  readonly mtimeMs: number
}

export interface RemoveOptions {
  readonly recursive: boolean
  readonly force: boolean
}

/** Minimal fs surface consumed by the tavern store; see docs/02 §10.1. */
export interface TavernFs {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  appendFile(path: string, bytes: Uint8Array): Promise<void>
  readdir(path: string): Promise<string[]>
  mkdir(path: string): Promise<void>
  rm(path: string, options: RemoveOptions): Promise<void>
  unlink(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  stat(path: string): Promise<FileStat>
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>
}

export const splitPath = (path: string): string[] => {
  const segments = path.split('/').filter((segment) => segment.length > 0 && segment !== '.')
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`Path traversal is not allowed: ${path}`)
  }
  return segments
}