import type { ModelJsonObject, ModelJsonValue } from '@moluoxixi/config-form-model'

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_STRING_LENGTH = 16_384
const MAX_ARRAY_LENGTH = 10_000
const MAX_TOTAL_CHARACTERS = 8_000_000

/** Shared wire budget, including keys and otherwise unrecognized properties. */
export function isRuntimeHostJsonValue(value: unknown, maxValues = 10_000): value is ModelJsonValue {
  const ancestors = new Set<object>()
  let remainingValues = maxValues
  let remainingCharacters = MAX_TOTAL_CHARACTERS

  function visit(entry: unknown, depth: number): boolean {
    if (--remainingValues < 0 || depth > 64)
      return false
    if (typeof entry === 'string') {
      remainingCharacters -= entry.length
      return entry.length <= MAX_STRING_LENGTH && remainingCharacters >= 0
    }
    if (entry === null || typeof entry === 'boolean')
      return true
    if (typeof entry === 'number')
      return Number.isFinite(entry)
    if (typeof entry !== 'object' || ancestors.has(entry))
      return false
    const array = Array.isArray(entry)
    if (!array && Object.getPrototypeOf(entry) !== Object.prototype && Object.getPrototypeOf(entry) !== null)
      return false
    if (array && entry.length > MAX_ARRAY_LENGTH)
      return false
    const keys = Reflect.ownKeys(entry)
    if (array && keys.length !== entry.length + 1)
      return false
    ancestors.add(entry)
    const valid = keys.every((key, index) => {
      if (array && key === 'length')
        return true
      if (typeof key !== 'string' || UNSAFE_KEYS.has(key) || key.length > MAX_STRING_LENGTH)
        return false
      remainingCharacters -= key.length
      if (remainingCharacters < 0 || (array && key !== String(index)))
        return false
      const property = Object.getOwnPropertyDescriptor(entry, key)
      return !!property && property.enumerable && Object.hasOwn(property, 'value') && visit(property.value, depth + 1)
    })
    ancestors.delete(entry)
    return valid
  }

  return visit(value, 0)
}

export function isRuntimeHostJsonObject(value: unknown): value is ModelJsonObject {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && isRuntimeHostJsonValue(value)
}

export const isRuntimeHostJson = isRuntimeHostJsonValue
