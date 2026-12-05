import type { StorageItem } from './types'

export function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`[indexed-db] ${fieldName} must be a non-empty string`)
  }
}

export type StorageItemsInput<T> = Array<StorageItem<T>> | Record<string, T>
