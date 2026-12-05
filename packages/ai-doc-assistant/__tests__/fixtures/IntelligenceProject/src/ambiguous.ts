import Card from './widgets/InventoryCard.vue'

export * from './left'
export { default as Missing } from './missing.vue'
export * from './right'

function transform(component: unknown) {
  return { component }
}

export const Wrapped = transform(Card)
