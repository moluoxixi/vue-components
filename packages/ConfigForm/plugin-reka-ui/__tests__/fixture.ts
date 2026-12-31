export interface FormValues {
  city: string | number | null
  search: string | number | null
  many: (string | number)[]
  lookup: (string | number)[]
  radio: string | number
  check: boolean | 'indeterminate'
  enabled: boolean
  count: number | undefined
  range: number[]
  tags: string[]
  pin: string[]
}

export const options = [
  { value: 0, label: 'Zero' },
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'blocked', label: 'Blocked', disabled: true },
]
