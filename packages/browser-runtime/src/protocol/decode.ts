/**
 * Composable runtime validators for data that crosses the worker boundary.
 *
 * A decoder checks one value and returns it typed, or throws a `DecodeError`
 * naming the failing path. Object decoders require every declared field and drop
 * unknown keys, so a message can neither omit required data nor smuggle extra
 * fields into the runtime.
 */

export class DecodeError extends Error {
  readonly path: string
  readonly expected: string

  constructor(path: string, expected: string) {
    super(`${path} must be ${expected}`)
    this.name = 'DecodeError'
    this.path = path
    this.expected = expected
  }
}

export interface Decoder<A> {
  readonly read: (input: unknown, path: string) => A
}

export type DecoderValue<D> = D extends Decoder<infer A> ? A : never

type ObjectValue<F extends Record<string, Decoder<unknown>>> = {
  readonly [K in keyof F]: DecoderValue<F[K]>
}

type PartialObjectValue<F extends Record<string, Decoder<unknown>>> = {
  readonly [K in keyof F]?: DecoderValue<F[K]>
}

const isRecord = (input: unknown): input is Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input)

/** Any string, including empty. */
export const string: Decoder<string> = {
  read: (input, path) => {
    if (typeof input !== 'string') {
      throw new DecodeError(path, 'a string')
    }
    return input
  },
}

/** Any string with at least one non-whitespace character. */
export const nonEmptyString: Decoder<string> = {
  read: (input, path) => {
    const value = string.read(input, path)
    if (value.trim() === '') {
      throw new DecodeError(path, 'a non-empty string')
    }
    return value
  },
}

/** Any finite number. */
export const number: Decoder<number> = {
  read: (input, path) => {
    if (typeof input !== 'number' || !Number.isFinite(input)) {
      throw new DecodeError(path, 'a finite number')
    }
    return input
  },
}

/** A finite number inside `[min, max]`, both bounds inclusive. */
export const numberBetween = (min: number, max: number): Decoder<number> => ({
  read: (input, path) => {
    const value = number.read(input, path)
    if (value < min || value > max) {
      throw new DecodeError(path, `a number between ${String(min)} and ${String(max)}`)
    }
    return value
  },
})

/** A safe integer inside `[min, max]`; a null bound is open. */
export const integer = (min: number | null, max: number | null): Decoder<number> => ({
  read: (input, path) => {
    const value = number.read(input, path)
    const below = min !== null && value < min
    const above = max !== null && value > max
    if (!Number.isSafeInteger(value) || below || above) {
      const lower = min === null ? '' : ` >= ${String(min)}`
      const upper = max === null ? '' : ` <= ${String(max)}`
      throw new DecodeError(path, `an integer${lower}${upper}`)
    }
    return value
  },
})

export const boolean: Decoder<boolean> = {
  read: (input, path) => {
    if (typeof input !== 'boolean') {
      throw new DecodeError(path, 'a boolean')
    }
    return input
  },
}

export const bytes: Decoder<Uint8Array> = {
  read: (input, path) => {
    if (!(input instanceof Uint8Array)) {
      throw new DecodeError(path, 'a Uint8Array')
    }
    return input
  },
}

/** Escape hatch for values the runtime validates elsewhere (file contents handed to a parser). */
export const raw: Decoder<unknown> = { read: (input) => input }

/** Any non-array object; its values stay unknown. */
export const rawObject: Decoder<Readonly<Record<string, unknown>>> = {
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object')
    }
    return input
  },
}

export const literal = <V extends string | number | boolean>(value: V): Decoder<V> => ({
  read: (input, path) => {
    if (input !== value) {
      throw new DecodeError(path, `"${String(value)}"`)
    }
    return value
  },
})

export const oneOf = <V extends readonly string[]>(values: V): Decoder<V[number]> => ({
  read: (input, path) => {
    for (const value of values) {
      if (input === value) {
        return value
      }
    }
    throw new DecodeError(path, `one of ${values.map((value) => `"${value}"`).join(', ')}`)
  },
})

export const nullable = <A>(item: Decoder<A>): Decoder<A | null> => ({
  read: (input, path) => (input === null ? null : item.read(input, path)),
})

const FAILED = Symbol('failed')

const tryRead = <A>(decoder: Decoder<A>, input: unknown, path: string): A | typeof FAILED => {
  try {
    return decoder.read(input, path)
  } catch (error) {
    if (error instanceof DecodeError) {
      return FAILED
    }
    throw error
  }
}

/** The first decoder that accepts the value wins; `label` describes the accepted shapes. */
export const union = <D extends readonly Decoder<unknown>[]>(
  decoders: D,
  label: string
): Decoder<DecoderValue<D[number]>> => ({
  read: (input, path) => {
    for (const decoder of decoders) {
      const value = tryRead(decoder, input, path)
      if (value !== FAILED) {
        return value as DecoderValue<D[number]>
      }
    }
    throw new DecodeError(path, label)
  },
})

export const array = <A>(item: Decoder<A>): Decoder<readonly A[]> => ({
  read: (input, path) => {
    if (!Array.isArray(input)) {
      throw new DecodeError(path, 'an array')
    }
    return input.map((element, index) => item.read(element, `${path}[${String(index)}]`))
  },
})

export const record = <A>(item: Decoder<A>): Decoder<Readonly<Record<string, A>>> => ({
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object')
    }
    const output: Record<string, A> = {}
    for (const [key, value] of Object.entries(input)) {
      output[key] = item.read(value, `${path}.${key}`)
    }
    return output
  },
})

/** Requires every declared field and ignores undeclared keys. */
export const object = <F extends Record<string, Decoder<unknown>>>(
  fields: F
): Decoder<ObjectValue<F>> => ({
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object')
    }
    const output: Record<string, unknown> = {}
    for (const [key, decoder] of Object.entries(fields)) {
      if (!Object.hasOwn(input, key)) {
        throw new DecodeError(`${path}.${key}`, `present ("${key}" is missing from ${path})`)
      }
      output[key] = decoder.read(input[key], `${path}.${key}`)
    }
    return output as ObjectValue<F>
  },
})

/** Validates and copies only the fields that are present; absent fields stay absent. */
export const partial = <F extends Record<string, Decoder<unknown>>>(
  fields: F
): Decoder<PartialObjectValue<F>> => ({
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object')
    }
    const output: Record<string, unknown> = {}
    for (const [key, decoder] of Object.entries(fields)) {
      if (Object.hasOwn(input, key) && input[key] !== undefined) {
        output[key] = decoder.read(input[key], `${path}.${key}`)
      }
    }
    return output as PartialObjectValue<F>
  },
})

const assertJsonValue = (value: unknown, path: string, stack: Set<object>): void => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new DecodeError(path, 'a finite number')
    }
    return
  }
  if (Array.isArray(value) || isRecord(value)) {
    if (stack.has(value)) {
      throw new DecodeError(path, 'an acyclic JSON value')
    }
    stack.add(value)
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        assertJsonValue(value[index], `${path}[${String(index)}]`, stack)
      }
    } else {
      for (const [key, entry] of Object.entries(value)) {
        assertJsonValue(entry, `${path}.${key}`, stack)
      }
    }
    stack.delete(value)
    return
  }
  throw new DecodeError(path, 'a JSON value (null, string, finite number, boolean, array or object)')
}

/** Any JSON object; rejects cycles, functions, undefined, bigint and non-finite numbers. */
export const jsonObject: Decoder<Readonly<Record<string, unknown>>> = {
  read: (input, path) => {
    if (!isRecord(input)) {
      throw new DecodeError(path, 'an object')
    }
    assertJsonValue(input, path, new Set<object>())
    return input as Readonly<Record<string, unknown>>
  },
}

export const decode = <A>(input: unknown, decoder: Decoder<A>, root: string): A =>
  decoder.read(input, root)
