<script setup lang="ts">
import TelegramLogo from './TelegramLogo.vue'
import UiIcon from './UiIcon.vue'

const features = [
  'Вхід за номером телефону та кодом із застосунку',
  'Підтримка хмарного пароля (2FA) і підтвердження email',
  'Сесія зберігається лише у вашому браузері',
]
</script>

<template>
  <aside class="brand" aria-label="Про застосунок">
    <div class="brand__glow brand__glow--one" aria-hidden="true"></div>
    <div class="brand__glow brand__glow--two" aria-hidden="true"></div>

    <header class="brand__head">
      <span class="brand__logo"><TelegramLogo :size="36" /></span>
      <span class="brand__name">Telegram Web</span>
      <span class="brand__tag">MTProto</span>
    </header>

    <div class="brand__body">
      <h2 class="brand__title">Увесь Telegram —<br />просто у браузері.</h2>
      <p class="brand__lead">
        Особистий вебклієнт на Vue 3 та MTProto. Входьте у свій акаунт так само, як у застосунку.
      </p>

      <div class="chat" aria-hidden="true">
        <div class="chat__head">
          <span class="chat__avatar">T</span>
          <div>
            <span class="chat__title">Telegram</span>
            <span class="chat__status">онлайн</span>
          </div>
        </div>
        <div class="chat__bubble chat__bubble--in">
          Код підтвердження вже чекає у твоєму Telegram 👀
        </div>
        <div class="chat__bubble chat__bubble--out">Вводжу…</div>
      </div>
    </div>

    <ul class="brand__features">
      <li v-for="feature in features" :key="feature">
        <span class="brand__check"><UiIcon name="check" :size="14" /></span>
        {{ feature }}
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.brand {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 32px;
  min-height: 660px;
  padding: 44px 46px 42px;
  border-radius: 34px;
  color: #fff;
  background: linear-gradient(158deg, #3ab6f5 0%, #1f8fe0 52%, #1362b8 100%);
  box-shadow: 0 30px 70px -30px rgba(18, 98, 184, 0.6);
}

.brand__glow {
  position: absolute;
  z-index: -1;
  border-radius: 50%;
  pointer-events: none;
}

.brand__glow--one {
  top: -140px;
  right: -120px;
  width: 420px;
  height: 420px;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.22) 0%, transparent 68%);
}

.brand__glow--two {
  bottom: -180px;
  left: -140px;
  width: 460px;
  height: 460px;
  background: radial-gradient(circle, rgba(6, 58, 128, 0.4) 0%, transparent 66%);
}

.brand__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand__logo {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 15px;
  background: rgba(255, 255, 255, 0.16);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
}

.brand__name {
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.brand__tag {
  margin-left: 2px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.15);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.brand__body {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.brand__title {
  margin: 0;
  font-size: clamp(34px, 3.4vw, 48px);
  line-height: 1.08;
  font-weight: 700;
  letter-spacing: -0.025em;
}

.brand__lead {
  margin: 0;
  max-width: 42ch;
  font-size: 17px;
  line-height: 1.55;
  color: rgba(255, 255, 255, 0.86);
}

.chat {
  margin-top: 10px;
  width: min(340px, 100%);
  padding: 16px 16px 18px;
  border-radius: 22px;
  background: rgba(255, 255, 255, 0.13);
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, 0.2),
    0 24px 40px -24px rgba(5, 47, 103, 0.55);
  backdrop-filter: blur(10px);
  display: flex;
  flex-direction: column;
  gap: 9px;
  transform: rotate(-1.4deg);
}

.chat__head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
}

.chat__avatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: #fff;
  color: #1f8fe0;
  font-size: 16px;
  font-weight: 700;
}

.chat__head div {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.chat__title {
  font-size: 14.5px;
  font-weight: 600;
}

.chat__status {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}

.chat__bubble {
  max-width: 88%;
  padding: 9px 13px;
  border-radius: 15px;
  font-size: 14px;
  line-height: 1.4;
}

.chat__bubble--in {
  align-self: flex-start;
  background: rgba(255, 255, 255, 0.94);
  color: #17324a;
  border-bottom-left-radius: 5px;
}

.chat__bubble--out {
  align-self: flex-end;
  background: #ffffff;
  color: #1b78c4;
  font-weight: 600;
  border-bottom-right-radius: 5px;
  box-shadow: 0 6px 14px -8px rgba(5, 47, 103, 0.5);
}

.brand__features {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.brand__features li {
  display: flex;
  align-items: center;
  gap: 11px;
  font-size: 15px;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.92);
}

.brand__check {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.24);
}

@media (max-width: 1180px) {
  .brand {
    padding: 38px 36px 36px;
  }
}

@media (max-height: 760px) and (min-width: 981px) {
  .brand {
    min-height: 0;
    gap: 22px;
    padding: 34px 40px 32px;
  }

  .chat {
    display: none;
  }
}
</style>
