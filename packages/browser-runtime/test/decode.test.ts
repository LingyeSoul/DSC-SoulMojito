import { describe, expect, it } from 'vitest'
import {
  array,
  boolean,
  bytes,
  DecodeError,
  decode,
  integer,
  nullable,
  number,
  numberBetween,
  object,
  oneOf,
  partial,
  rawObject,
  record,
  string,
  union,
} from '../src/protocol/decode.js'

const failPath = (input: unknown, run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    if (error instanceof DecodeError) {
      return error.path
    }
    throw error
  }
  throw new Error(`expected "${String(input)}" to be rejected`)
}

describe('decode', () => {
  it('reads nested objects and drops keys the schema does not declare', () => {
    const schema = object({ name: string, tags: array(string), meta: object({ depth: integer(0, 10) }) })
    expect(
      decode({ name: 'a', tags: ['x'], meta: { depth: 3 }, smuggled: true }, schema, 'params')
    ).toEqual({ name: 'a', tags: ['x'], meta: { depth: 3 } })
  })

  it('names the exact path of the first invalid value', () => {
    const schema = object({ a: object({ b: array(number) }) })
    expect(failPath({ a: { b: [1, 'x'] } }, () => decode({ a: { b: [1, 'x'] } }, schema, 'p'))).toBe(
      'p.a.b[1]'
    )
    expect(failPath([], () => decode([], rawObject, 'p'))).toBe('p')
    expect(failPath('x', () => decode({ v: 'x' }, object({ v: bytes }), 'p'))).toBe('p.v')
  })

  it('requires every declared field', () => {
    const schema = object({ name: string, enabled: boolean })
    const error = (() => {
      try {
        return decode({ name: 'a' }, schema, 'p') as unknown
      } catch (caught) {
        return caught
      }
    })()
    expect(error).toBeInstanceOf(DecodeError)
    expect((error as DecodeError).path).toBe('p.enabled')
    expect((error as DecodeError).message).toContain('"enabled" is missing from p')
  })

  it('partial validates and copies only the fields that are present', () => {
    const schema = partial({ a: number, b: boolean, c: nullable(string) })
    expect(decode({ a: 1, junk: 'x', b: undefined }, schema, 'p')).toEqual({ a: 1 })
    expect(failPath({ b: 'yes' }, () => decode({ b: 'yes' }, schema, 'p'))).toBe('p.b')
  })

  it('applies bounds to numbers and integers', () => {
    expect(decode(1.5, number, 'n')).toBe(1.5)
    expect(failPath('x', () => decode('x', number, 'n'))).toBe('n')
    expect(decode(4, numberBetween(1, 5), 'n')).toBe(4)
    expect(failPath(6, () => decode(6, numberBetween(1, 5), 'n'))).toBe('n')
    expect(decode(7, integer(1, null), 'n')).toBe(7)
    expect(failPath(0, () => decode(0, integer(1, null), 'n'))).toBe('n')
    expect(failPath(1.5, () => decode(1.5, integer(null, 10), 'n'))).toBe('n')
  })

  it('nullable, oneOf and record narrow their contents', () => {
    expect(decode(null, nullable(string), 'n')).toBeNull()
    expect(decode('a', nullable(string), 'n')).toBe('a')
    expect(decode('at_depth', oneOf(['in_prompt', 'at_depth'] as const), 'n')).toBe('at_depth')
    expect(failPath('elsewhere', () => decode('elsewhere', oneOf(['in_prompt', 'at_depth'] as const), 'n'))).toBe('n')
    expect(decode({ x: 1, y: 2 }, record(number), 'n')).toEqual({ x: 1, y: 2 })
    expect(failPath({ x: '1' }, () => decode({ x: '1' }, record(number), 'n'))).toBe('n.x')
  })

  it('union accepts the first matching shape and reports its label otherwise', () => {
    const value = union([number, string, boolean, array(number)], 'a number, string, boolean or number array')
    expect(decode([1, 2], value, 'n')).toEqual([1, 2])
    expect(decode(false, value, 'n')).toBe(false)
    const error = (() => {
      try {
        return decode({ a: 1 }, value, 'n') as unknown
      } catch (caught) {
        return caught
      }
    })() as DecodeError
    expect(error.path).toBe('n')
    expect(error.expected).toBe('a number, string, boolean or number array')
  })
})
