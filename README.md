# Telegram Web Client

Легкий веб-клієнт Telegram на Vue 3 + TypeScript + Vite з підключенням через MTProto ([teleproto](https://www.npmjs.com/package/teleproto)).

> Проєкт у стані активної розробки (гілка `design` містить редизайн UI).

## Можливості

### Авторизація
- Вхід по номеру телефону з кодом підтвердження (SMS / Telegram / дзвінок).
- Підтримка 2FA (хмарний пароль).
- Підтримка email-кроку, якщо Telegram вимагає підтвердження пошти.
- Збереження сесії в `localStorage` (автовідновлення після перезавантаження).
- Профіль поточного користувача (імʼя, username, телефон, ID, Premium) + вихід.

### Чати
- Список діалогів (особисті, групи, канали, боти, “Збережене”) з пошуком.
- Фільтри зліва: **Чати / Канали / Боти / Профіль**.
- Автооновлення діалогів, unread-лічильники, сортування за активністю.
- Відкриття чату з URL (`/:chatId`) + збереження останнього відкритого чату/вкладки.
- Завантаження історії повідомлень, догрузка старіших, позначення прочитаним.
- Надсилання текстових повідомлень (`Enter` — надіслати, `Shift+Enter` — новий рядок), чернетки по чатах.
- Кеш повідомлень/скролу по чатах у памʼяті (швидке повернення між чатами).
- Пошук по повідомленнях у відкритому чаті (права панель інформації).
- Медіа: фото, відео, голосові, аудіо, стікери, GIF/документи (завантаження через MTProto).

### Медіа / аудіо
- Вбудоване відтворення аудіо/voice/відео.
- **Глобальний плеєр** (mini-store): відтворення продовжується при перемиканні чатів.
- Керування плеєром: play/pause, prev/next, seek, гучність, stop.
- Черга треків формується з audio/voice повідомлень відкритого чату (з догрузкою по потребі).
- Інтеграція з Media Session API (системні/браузерні media-кнопки).

### Субтитри / розпізнавання / озвучення
- Розпізнавання мовлення з аудіо/відео через browser SpeechRecognition (де доступно).
- Переклад розпізнаного тексту через browser Translator API (коли доступний).
- Озвучення тексту (speechSynthesis) з підсвічуванням слів (Highlight API, якщо підтримується).
- Блок субтитрів у медіа-картці відкривається по кнопці (не показується постійно).

### Інтерфейс
- Редизайнований UI з темами: світла / темна (Dracula).
- Перемикач теми та перемикач звуків UI (Web Audio, без аудіофайлів).
- Compact-режим списку чатів (аватарки).
- Адаптивна верстка (desktop/tablet/mobile).
- PWA: manifest, service worker, іконки, кнопка “Встановити застосунок” (коли браузер дозволяє).

## Технології
- Vue 3 + `<script setup>` + TypeScript
- Vite
- `teleproto` (MTProto)
- Web Audio API / View Transitions / Media Session / SpeechRecognition / Translator / speechSynthesis (залежно від браузера)

## Структура

```text
src/
  App.vue                    # root-стан застосунку: auth/session/chats/profile
  main.ts                    # bootstrap + тема + реєстрація SW
  style.css                  # глобальні стилі/теми
  components/
    AuthBrandPanel.vue       # брендинг для екранів авторизації
    LoginView.vue            # вхід: API keys, телефон, код, 2FA, email
    ChatsView.vue            # список чатів, фільтри, глобальний плеєр, стан UI
    ChatPane.vue             # вікно чату, історія, надсилання
    MessageBubble.vue        # повідомлення
    MediaContent.vue         # медіа/аудіо/відео + субтитри/озвучення
    ProfileView.vue          # профіль користувача
    TelegramLogo.vue, UiIcon.vue
  composables/
    useTheme.ts              # тема (light/dracula), persist
    useSpeechSynthesis.ts    # TTS + highlight
  stores/
    player.ts                # глобальний аудіо-плеєр (store)
  telegram/
    client.ts                # MTProto client/session/API
    chat.ts                  # діалоги/повідомлення/медіа/оновлення
    storage.ts               # localStorage для API keys/сесії
    errors.ts                # мапінг Telegram помилок
  utils/
    sounds.ts                # UI-звуки (Web Audio)
    audioSpeech.ts           # SpeechRecognition / Translator helpers
    avatar.ts, format.ts     # утиліти
public/
  manifest.webmanifest       # PWA manifest
  sw.js                      # service worker
  icons/                     # PWA icons
```

## Запуск

```bash
npm install
npm run dev
```

Dev-сервер Vite запускається на `http://127.0.0.1:9898/` (див. `vite.config.ts`).

## Збірка

```bash
npm run build
npm run preview
```

## API ключі Telegram (MTProto)

Для роботи потрібні `api_id` та `api_hash`.

Можливі варіанти:
1. Ввести на екрані входу (зберігаються локально в `localStorage` цього браузера).
2. Задати через env:

```bash
VITE_TELEGRAM_API_ID=1234567
VITE_TELEGRAM_API_HASH=0123456789abcdef0123456789abcdef
```

Отримати ключі можна на https://my.telegram.org/apps (API development tools).

## PWA / Deploy

- PWA вже налаштовано (manifest + service worker + icons).
- Для Vercel додано `vercel.json` з SPA rewrite на `index.html` (для роутів типу `/:chatId`).

Стабільний прод-URL (якщо налаштований у Vercel проєкті):
- https://web-telegram-client.vercel.app

## Примітки

- Деякі можливості (SpeechRecognition / Translator / Media Session / PWA install prompt) залежать від браузера та платформи.
- Це веб-клієнт, а не офіційний десктоп/мобільний застосунок Telegram.
