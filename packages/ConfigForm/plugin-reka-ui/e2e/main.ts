import { createApp } from 'vue'
import FocusFixture from '../__tests__/FocusFixture.vue'

const query = new URLSearchParams(location.search)
createApp(FocusFixture, {
  manual: query.has('manual'),
  trigger: query.has('change') ? 'change' : 'blur',
}).mount('#app')
