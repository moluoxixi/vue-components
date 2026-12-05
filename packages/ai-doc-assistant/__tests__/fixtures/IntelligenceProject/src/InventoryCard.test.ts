import { mount } from '@vue/test-utils'
import { InventoryCard } from './index'

void mount(InventoryCard, {
  props: { item: { id: 3 }, mode: 'full' },
  slots: { status: 'In stock' },
})
