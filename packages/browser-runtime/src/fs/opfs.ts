import type { FileStat, TavernFs } from './types.js'
import { splitPath } from './types.js'

const notFound = (path: string, cause: unknown): Error => {
  const error = new Error(`OPFS entry not found: ${path}`, { cause })
  error.name = 'NotFoundError'
  return error
}

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && error.name === 'NotFoundError'

const getDirectory = async (
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean
): Promise<FileSystemDirectoryHandle> => {
  let handle = root
  for (const segment of splitPath(path)) {
    handle = await handle.getDirectoryHandle(segment, { create })
  }
  return handle
}

const getParent = async (
  root: FileSystemDirectoryHandle,
  path: string
): Promise<{ parent: FileSystemDirectoryHandle; name: string }> => {
  const segments = splitPath(path)
  const name = segments.at(-1)
  if (name === undefined) {
    throw new Error(`Path has no file segment: ${path}`)
  }
  const parent = await getDirectory(root, segments.slice(0, -1).join('/'), false)
  return { parent, name }
}

const getFileHandle = async (
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean
): Promise<FileSystemFileHandle> => {
  try {
    const { parent, name } = await getParent(root, path)
    return await parent.getFileHandle(name, { create })
  } catch (error) {
    if (isNotFound(error)) {
      throw error
    }
    throw notFound(path, error)
  }
}

const toChunk = (bytes: Uint8Array): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

const writeBytes = async (handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> => {
  const writable = await handle.createWritable()
  try {
    await writable.write(toChunk(bytes))
  } finally {
    await writable.close()
  }
}

export const createOpfsFs = (root: FileSystemDirectoryHandle): TavernFs => ({
  readFile: async (path) => {
    const handle = await getFileHandle(root, path, false)
    const file = await handle.getFile()
    return new Uint8Array(await file.arrayBuffer())
  },
  writeFile: async (path, bytes) => {
    const handle = await getFileHandle(root, path, true)
    await writeBytes(handle, bytes)
  },
  appendFile: async (path, bytes) => {
    const handle = await getFileHandle(root, path, true)
    const existing = await handle.getFile()
    const writable = await handle.createWritable({ keepExistingData: true })
    try {
      await writable.seek(existing.size)
      await writable.write(toChunk(bytes))
    } finally {
      await writable.close()
    }
  },
  readdir: async (path) => {
    const directory = await getDirectory(root, path, false)
    const names: string[] = []
    for await (const handle of directory.values()) {
      names.push(handle.name)
    }
    return names.sort()
  },
  mkdir: async (path) => {
    await getDirectory(root, path, true)
  },
  rm: async (path, options) => {
    try {
      const { parent, name } = await getParent(root, path)
      await parent.removeEntry(name, { recursive: options.recursive })
    } catch (error) {
      if (options.force && isNotFound(error)) {
        return
      }
      throw error
    }
  },
  unlink: async (path) => {
    const { parent, name } = await getParent(root, path)
    await parent.removeEntry(name)
  },
  rename: async (from, to) => {
    const fromHandle = await getFileHandle(root, from, false)
    const move = (fromHandle as FileSystemFileHandle & { move?: (name: string) => Promise<void> }).move
    if (typeof move === 'function') {
      const { name } = await getParent(root, to)
      await move.call(fromHandle, name)
      return
    }
    const bytes = await fromHandle.getFile().then((file) => file.arrayBuffer())
    await writeBytes(await getFileHandle(root, to, true), new Uint8Array(bytes))
    const { parent, name } = await getParent(root, from)
    await parent.removeEntry(name)
  },
  stat: async (path): Promise<FileStat> => {
    const handle = await getFileHandle(root, path, false)
    const file = await handle.getFile()
    return { size: file.size, mtimeMs: file.lastModified }
  },
})

export const createOpfsRoot = async (directory: string): Promise<FileSystemDirectoryHandle> => {
  const storage = navigator.storage
  if (typeof storage.getDirectory !== 'function') {
    throw new Error('OPFS is unavailable: navigator.storage.getDirectory is missing')
  }
  try {
    const root = await storage.getDirectory()
    return await root.getDirectoryHandle(directory, { create: true })
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    throw new Error(`OPFS is unavailable or rejected the request (${detail})`, { cause: error })
  }
}