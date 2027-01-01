import { createApp } from 'vue'
import FocusFixture from '../__tests__/FocusFixture.vue'
import FormSemantics from '../__tests__/FormSemantics.vue'
import RequiredFields from '../__tests__/RequiredFields.vue'

const query = new URLSearchParams(location.search)
const manual = query.has('manual')
if (query.has('required'))
  createApp(RequiredFields, { manual, named: query.has('named') }).mount('#app')
else if (query.has('semantics'))
  createApp(FormSemantics, { manual, named: query.has('named'), native: query.has('native'), override: query.get('override') }).mount('#app')
else
  createApp(FocusFixture, { manual, trigger: query.has('change') ? 'change' : 'blur' }).mount('#app')
