import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

export function useWorkbenchViewport(onWidthChange: (width: number) => void) {
  const phone = ref(typeof window !== 'undefined' && window.innerWidth < 768)
  const compactComposer = ref(phone.value)
  const height = ref<number>()
  const top = ref(0)
  const keyboardOpen = ref(false)
  let fullHeight = 0
  let previousWidth = 0

  function measure(): void {
    const width = window.innerWidth
    const viewport = window.visualViewport
    if (width !== previousWidth)
      onWidthChange(width)
    phone.value = width < 768
    compactComposer.value = phone.value || window.innerHeight <= 480
    if (!phone.value || (viewport && viewport.scale > 1.01)) {
      previousWidth = width
      height.value = undefined
      top.value = 0
      keyboardOpen.value = false
      return
    }
    const visibleHeight = Math.floor(viewport?.height ?? window.innerHeight)
    const focused = document.activeElement?.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="button"]), [contenteditable="true"]')
    if (previousWidth !== width || !focused)
      fullHeight = window.innerHeight
    previousWidth = width
    keyboardOpen.value = Boolean(focused && fullHeight - visibleHeight > 100)
    height.value = visibleHeight
    top.value = viewport?.offsetTop ?? 0
  }

  onMounted(() => {
    measure()
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('scroll', measure)
  })

  const viewportStyle = computed(() => height.value
    ? { '--wb-visible-height': `${height.value}px`, '--wb-visual-top': `${top.value}px` }
    : {})
  return { phone, compactComposer, keyboardOpen, viewportStyle }
}
