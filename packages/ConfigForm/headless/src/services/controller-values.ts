import type { ConfigFormValues } from '../types'
import type { ControllerNode } from '../types/controller-internal'
import { isReadonly, readonly } from 'vue'
import { collectAllConfigFormFields } from '../utils'

// Copies of a single file are equivalent, two different files with matching metadata are not.
const blobIdentities = new WeakMap<Blob, object>()

function blobIdentity(blob: Blob): object {
  let id = blobIdentities.get(blob)
  if (!id) {
    id = {}
    blobIdentities.set(blob, id)
  }
  return id
}

export function cloneControllerValue<T>(value: T): T {
  return cloneValue(value, new WeakMap()) as T
}

/**
 * Vue readonly cannot protect native mutators or descend into frozen containers.
 * Leave normal JSON values in place and isolate only affected branches.
 */
export function protectFormValues<T extends ConfigFormValues>(values: T): T {
  const seen = new WeakMap<object, unknown>()
  function protect(value: unknown): unknown {
    if (!value || typeof value !== 'object')
      return value
    if (seen.has(value))
      return seen.get(value)
    const prototype = Object.getPrototypeOf(value)
    if (!Object.isExtensible(value) || (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null))
      return cloneValue(value, seen)
    // A raw branch bypasses Vue's readonly proxy. Strip its non-enumerable opt-out marker.
    const raw = !isReadonly(value) && readonly(value) === value
    let result = raw ? Array.isArray(value) ? value.slice() : { ...value } : value
    seen.set(value, result)
    for (const key of Object.keys(value)) {
      const item = Reflect.get(value, key)
      const safe = protect(item)
      if (safe === item)
        continue
      if (result === value) {
        result = Array.isArray(value) ? value.slice() : { ...value }
        seen.set(value, result)
      }
      Object.defineProperty(result, key, { value: safe, configurable: true, writable: true, enumerable: true })
    }
    return result
  }
  return protect(values) as T
}

export function readControllerValue(values: ConfigFormValues, path: readonly (number | string)[]): unknown {
  let current: unknown = values
  for (const segment of path) {
    if (current === null || typeof current !== 'object')
      return undefined
    current = (current as Record<number | string, unknown>)[segment]
  }
  return current
}

export function equalControllerValues(left: unknown, right: unknown): boolean {
  return equalValue(left, right, new WeakMap())
}

export function createInitialControllerValues<TValues extends ConfigFormValues>(
  model: TValues,
  fields: ControllerNode<TValues>[],
  explicitDefaults?: Partial<TValues>,
): TValues {
  const values = cloneControllerValue(model)
  const defaults: ConfigFormValues = {}

  collectAllConfigFormFields(fields).forEach((field) => {
    if (field.defaultValue !== undefined)
      setConfigFormValue(defaults, field.field, field.defaultValue)
  })
  Object.entries(defaults).forEach(([field, value]) => {
    if (!Object.hasOwn(values, field))
      setConfigFormValue(values, field, value)
  })
  Object.entries(explicitDefaults ?? {}).forEach(([field, value]) => {
    setConfigFormValue(values, field, value)
  })

  return values
}

export function createResetControllerValues<TValues extends ConfigFormValues>(
  initialValues: TValues,
  fields: ControllerNode<TValues>[],
): TValues {
  let values = initialValues
  collectAllConfigFormFields(fields).forEach((field) => {
    if (!Object.hasOwn(values, field.field) && field.defaultValue !== undefined) {
      if (values === initialValues)
        values = { ...initialValues }
      setConfigFormValue(values, field.field, field.defaultValue)
    }
  })
  return values
}

export function normalizeControllerFieldNames(
  fields?: string | string[],
): string[] | undefined {
  if (fields === undefined)
    return undefined
  return Array.isArray(fields) ? [...fields] : [fields]
}

export function setConfigFormValue(
  values: ConfigFormValues,
  field: string,
  value: unknown,
): void {
  Object.defineProperty(values, field, {
    configurable: true,
    enumerable: true,
    value: cloneControllerValue(value),
    writable: true,
  })
}

function cloneValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object')
    return value
  const existing = seen.get(value)
  if (existing !== undefined)
    return existing
  let copy: object | undefined
  if (value instanceof Date) {
    copy = Object.setPrototypeOf(new Date(value.getTime()), Object.getPrototypeOf(value))
  }
  else if (value instanceof RegExp) {
    copy = new RegExp(value.source, value.flags)
  }
  else if (value instanceof ArrayBuffer) {
    copy = value.slice(0)
  }
  else if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView) {
      copy = new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
    }
    else {
      const Constructor = value.constructor as new (source: ArrayLike<number>) => ArrayBufferView
      copy = new Constructor(value as unknown as ArrayLike<number>)
    }
  }
  if (copy) {
    seen.set(value, copy)
    return copy
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    const file = typeof File !== 'undefined' && value instanceof File
      ? new File([value], value.name, { type: value.type, lastModified: value.lastModified })
      : new Blob([value], { type: value.type })
    blobIdentities.set(file, blobIdentity(value))
    seen.set(value, file)
    for (const key of Object.keys(value)) {
      Object.defineProperty(file, key, {
        value: cloneValue(Reflect.get(value, key), seen),
        configurable: true,
        enumerable: true,
        writable: true,
      })
    }
    return file
  }
  if (value instanceof Promise || value instanceof WeakMap || value instanceof WeakSet)
    return value

  if (Array.isArray(value)) {
    const result: unknown[] = []
    result.length = value.length
    seen.set(value, result)
    value.forEach((item, index) => {
      result[index] = cloneValue(item, seen)
    })
    return result
  }
  if (value instanceof Map) {
    const result = new Map<unknown, unknown>()
    seen.set(value, result)
    value.forEach((item, key) => result.set(cloneValue(key, seen), cloneValue(item, seen)))
    return result
  }
  if (value instanceof Set) {
    const result = new Set<unknown>()
    seen.set(value, result)
    value.forEach(item => result.add(cloneValue(item, seen)))
    return result
  }

  const result = Object.create(Object.getPrototypeOf(value)) as Record<PropertyKey, unknown>
  seen.set(value, result)
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor)
      continue
    if ('value' in descriptor) {
      descriptor.value = cloneValue(descriptor.value, seen)
      descriptor.writable = true
      descriptor.configurable = true
    }
    Object.defineProperty(result, key, descriptor)
  }
  return result
}

function equalValue(
  left: unknown,
  right: unknown,
  seen: WeakMap<object, object>,
): boolean {
  if (Object.is(left, right))
    return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right))
    return false
  const existing = seen.get(left)
  if (existing)
    return existing === right
  seen.set(left, right)

  if (typeof Blob !== 'undefined' && left instanceof Blob && right instanceof Blob) {
    return blobIdentity(left) === blobIdentity(right)
      && Object.keys(left).length === Object.keys(right).length
      && Object.keys(left).every(key => Object.hasOwn(right, key) && equalValue(Reflect.get(left, key), Reflect.get(right, key), seen))
  }
  if (left instanceof Date && right instanceof Date)
    return Object.is(left.getTime(), right.getTime())
  if (left instanceof RegExp && right instanceof RegExp)
    return left.source === right.source && left.flags === right.flags
  if (left instanceof ArrayBuffer && right instanceof ArrayBuffer)
    return equalBytes(new Uint8Array(left), new Uint8Array(right))
  if (ArrayBuffer.isView(left) && ArrayBuffer.isView(right)) {
    return equalBytes(
      new Uint8Array(left.buffer, left.byteOffset, left.byteLength),
      new Uint8Array(right.buffer, right.byteOffset, right.byteLength),
    )
  }
  if (left instanceof Map && right instanceof Map) {
    if (left.size !== right.size)
      return false
    const leftEntries = [...left.entries()]
    const rightEntries = [...right.entries()]
    return leftEntries.every(([key, value], index) =>
      equalValue(key, rightEntries[index]?.[0], seen)
      && equalValue(value, rightEntries[index]?.[1], seen))
  }
  if (left instanceof Set && right instanceof Set) {
    if (left.size !== right.size)
      return false
    const leftValues = [...left.values()]
    const rightValues = [...right.values()]
    return leftValues.every((value, index) => equalValue(value, rightValues[index], seen))
  }

  const leftKeys = Reflect.ownKeys(left)
  const rightKeys = Reflect.ownKeys(right)
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => {
      if (!Object.hasOwn(right, key))
        return false
      const leftDescriptor = Object.getOwnPropertyDescriptor(left, key)
      const rightDescriptor = Object.getOwnPropertyDescriptor(right, key)
      if (!leftDescriptor || !rightDescriptor)
        return false
      if ('value' in leftDescriptor && 'value' in rightDescriptor)
        return equalValue(leftDescriptor.value, rightDescriptor.value, seen)
      return leftDescriptor.get === rightDescriptor.get && leftDescriptor.set === rightDescriptor.set
    })
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((value, index) => value === right[index])
}
