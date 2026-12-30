<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { backgroundState, buildBackgroundSvgInner } from '../stores/background'

const time = ref(0)
let rafId = 0

function stopLoop(): void {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
}

function startLoop(): void {
  stopLoop()
  if (!backgroundState.enabled || !backgroundState.animate) return
  const tick = () => {
    time.value += 0.012
    rafId = requestAnimationFrame(tick)
  }
  rafId = requestAnimationFrame(tick)
}

watch(
  () => [backgroundState.enabled, backgroundState.animate],
  () => {
    if (!backgroundState.enabled || !backgroundState.animate) time.value = 0
    startLoop()
  },
)

onMounted(startLoop)
onBeforeUnmount(stopLoop)

const markup = computed(() =>
  buildBackgroundSvgInner(backgroundState, {
    isPreview: backgroundState.animate,
    time: time.value,
    idPrefix: 'tgChatBg',
  }),
)
</script>

<template>
  <div v-if="backgroundState.enabled" class="chat-background" aria-hidden="true">
    <svg
      class="chat-background__svg"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1920 1080"
      preserveAspectRatio="xMidYMid slice"
      v-html="markup"
    />
  </div>
</template>

<style scoped>
.chat-background {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.chat-background__svg {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
