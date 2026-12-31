import type { ControllerState } from '../types/controller-internal'

export function createControllerState(): ControllerState {
  return {
    schema: { scopedFields: [], valueScopes: [] },
    meta: { dirty: false, touched: false, fields: {} },
    submitting: false,
    touched: new Set(),
    validating: new Map(),
    validation: { errors: {}, issues: [] },
  }
}
