import type { FileStat, LockManagerLike, RemoveOptions, TavernFs } from './types.js'
import { splitPath } from './types.js'

interface Entry {
  bytes: Uint8Array
  mtimeMs: number
}

class MemoryFsError extends Error {
  readonly code: 'ENOENT' | 'ENOTDIR' | 'EISDIR'

  constructor(code: 'ENOENT' | 'ENOTDIR' | 'EISDIR', message: string) {
    super(message)
    this.name = code === 'ENOENT' ? 'NotFoundError' : code
    this.code = code
  }
}

/** Test double for TavernFs; never used as a production fallback. */
export const createMemoryFs = (): TavernFs & { readonly files: Map<string, Entry> } => {
  const files = new Map<string, Entry>()
  const dirs = new Set<string>([''])
  const key = (path: string): string => splitPath(path).join('/')
  const parentOf = (path: string): string => splitPath(path).slice(0, -1).join('/')

  const ensureDir = (path: string): void => {
    if (!dirs.has(path)) {
      throw new MemoryFsError('ENOENT', `Directory not found: ${path}`)
    }
  }

  return {
    files,
    readFile: async (path) => {
      const entry = files.get(key(path))
      if (entry === undefined) {
        throw new MemoryFsError('ENOENT', `File not found: ${path}`)
      }
      return new Uint8Array(entry.bytes)
    },
    writeFile: async (path, bytes) => {
      const normalized = key(path)
      ensureDir(parentOf(normalized))
      files.set(normalized, { bytes: new Uint8Array(bytes), mtimeMs: Date.now() })
    },
    appendFile: async (path, bytes) => {
      const normalized = key(path)
      ensureDir(parentOf(normalized))
      const entry = files.get(normalized)
      if (entry === undefined) {
        files.set(normalized, { bytes: new Uint8Array(bytes), mtimeMs: Date.now() })
        return
      }
      const merged = new Uint8Array(entry.bytes.length + bytes.length)
      merged.set(entry.bytes)
      merged.set(bytes, entry.bytes.length)
      entry.bytes = merged
      entry.mtimeMs = Date.now()
    },
    readdir: async (path) => {
      const normalized = key(path)
      if (files.has(normalized)) {
        throw new MemoryFsError('ENOTDIR', `Path is a file: ${path}`)
      }
      ensureDir(normalized)
      const prefix = normalized.length === 0 ? '' : `${normalized}/`
      const names = new Set<string>()
      for (const file of files.keys()) {
        if (file.startsWith(prefix) && !file.slice(prefix.length).includes('/')) {
          names.add(file.slice(prefix.length))
        }
      }
      for (const dir of dirs) {
        if (dir.startsWith(prefix) && dir !== normalized && !dir.slice(prefix.length).includes('/')) {
          names.add(dir.slice(prefix.length))
        }
      }
      return [...names].sort()
    },
    mkdir: async (path) => {
      const normalized = key(path)
      const segments = splitPath(path)
      let current = ''
      for (const segment of segments) {
        current = current.length === 0 ? segment : `${current}/${segment}`
        dirs.add(current)
      }
    },
    rm: async (path, options: RemoveOptions) => {
      const normalized = key(path)
      const file = files.get(normalized)
      if (file !== undefined) {
        files.delete(normalized)
        return
      }
      const prefix = `${normalized}/`
      const children = [...files.keys()].filter((candidate) => candidate.startsWith(prefix))
      const childDirs = [...dirs].filter((candidate) => candidate.startsWith(prefix))
      if (children.length === 0 && childDirs.length === 0 && normalized !== '') {
        if (options.force) {
          return
        }
        throw new MemoryFsError('ENOENT', `Entry not found: ${path}`)
      }
      if (!options.recursive && (children.length > 0 || childDirs.length > 0)) {
        throw new MemoryFsError('EISDIR', `Directory is not empty: ${path}`)
      }
      for (const child of children) {
        files.delete(child)
      }
      for (const child of childDirs) {
        dirs.delete(child)
      }
      dirs.delete(normalized)
    },
    unlink: async (path) => {
      const normalized = key(path)
      if (!files.delete(normalized)) {
        throw new MemoryFsError('ENOENT', `File not found: ${path}`)
      }
    },
    rename: async (from, to) => {
      const source = key(from)
      const entry = files.get(source)
      if (entry === undefined) {
        throw new MemoryFsError('ENOENT', `File not found: ${from}`)
      }
      const target = key(to)
      ensureDir(parentOf(target))
      files.set(target, entry)
      files.delete(source)
    },
    stat: async (path): Promise<FileStat> => {
      const entry = files.get(key(path))
      if (entry === undefined) {
        if (dirs.has(key(path))) {
          throw new MemoryFsError('EISDIR', `Path is a directory: ${path}`)
        }
        throw new MemoryFsError('ENOENT', `File not found: ${path}`)
      }
      return { size: entry.bytes.length, mtimeMs: entry.mtimeMs }
    },
  }
}

/** Test double for Web Locks that serializes per name. */
export const createMemoryLockManager = (): LockManagerLike => {
  const tails = new Map<string, Promise<unknown>>()
  return {
    request: async (name, callback) => {
      const previous = tails.get(name) ?? Promise.resolve()
      const run = previous.then(callback, callback)
      tails.set(
        name,
        run.catch(() => undefined)
      )
      return run
    },
  }
}

