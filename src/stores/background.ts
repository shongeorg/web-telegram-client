import { reactive, watch } from 'vue'

export type BackgroundIconMode = 'light' | 'dark'

export interface BackgroundPreset {
  id: string
  name: string
  colors: [string, string, string, string]
  iconMode: BackgroundIconMode
}

export interface BackgroundPattern {
  id: string
  name: string
  svg: string
}

export interface BackgroundConfig {
  enabled: boolean
  presetId: string
  colors: [string, string, string, string]
  patternId: string
  opacity: number
  scale: number
  rotation: number
  blur: number
  iconMode: BackgroundIconMode
  animate: boolean
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  { id: 'classic', name: 'Класичний TG', colors: ['#182b3a', '#1f4e5f', '#2c7a7b', '#1b3a4b'], iconMode: 'light' },
  { id: 'ocean', name: 'Нічний океан', colors: ['#0b132b', '#1c2541', '#274c77', '#3a506b'], iconMode: 'light' },
  { id: 'sunset', name: 'Захід сонця', colors: ['#4a1c40', '#8c2f39', '#d96b43', '#f4a261'], iconMode: 'light' },
  { id: 'emerald', name: 'Смарагдовий ліс', colors: ['#081c15', '#1b4332', '#2d6a4f', '#52b788'], iconMode: 'light' },
  { id: 'pastel', name: 'Пастельний', colors: ['#f2d7d9', '#d3cedf', '#9cb4cc', '#e8f3d6'], iconMode: 'dark' },
  { id: 'neon', name: 'Неон', colors: ['#1a0b2e', '#4c1d95', '#db2777', '#06b6d4'], iconMode: 'light' },
  { id: 'mono', name: 'Монохром', colors: ['#111315', '#1f2328', '#343a40', '#212529'], iconMode: 'light' },
]

export const BACKGROUND_PATTERNS: BackgroundPattern[] = [
  {
    id: 'space',
    name: 'Космос і зірки',
    svg: `
      <path d="M36 22a14 14 0 1 0 16 20 11 11 0 1 1-16-20z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="145" cy="48" r="14" stroke-width="2"/>
      <ellipse cx="145" cy="48" rx="26" ry="7" transform="rotate(-18 145 48)" stroke-width="2"/>
      <path d="M92 34l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M180 120l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M24 145l2.5 5.5 5.5 2.5-5.5 2.5-2.5 5.5-2.5-5.5-5.5-2.5 5.5-2.5z" stroke-width="1.6" stroke-linejoin="round"/>
      <g transform="translate(88 122) rotate(35)">
        <path d="M0-18c6 6 8 14 8 22H-8c0-8 2-16 8-22z" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="0" cy="-2" r="3" stroke-width="1.8"/>
        <path d="M-8 0l-5 8h5M8 0l5 8h-5M-4 4v6M4 4v6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <circle cx="62" cy="78" r="2.2" fill="currentColor" stroke="none"/>
      <circle cx="122" cy="95" r="1.8" fill="currentColor" stroke="none"/>
      <circle cx="164" cy="170" r="2.2" fill="currentColor" stroke="none"/>
      <circle cx="54" cy="176" r="1.8" fill="currentColor" stroke="none"/>
    `,
  },
  {
    id: 'messenger',
    name: 'Месенджер і чати',
    svg: `
      <path d="M22 36a14 14 0 0 1 14-14h18a14 14 0 0 1 0 28H40l-10 7v-7h-2a6 6 0 0 1-6-6z" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="36" cy="36" r="1.8" fill="currentColor" stroke="none"/>
      <circle cx="45" cy="36" r="1.8" fill="currentColor" stroke="none"/>
      <circle cx="54" cy="36" r="1.8" fill="currentColor" stroke="none"/>
      <path d="M128 38l38-15-11 36-11-12-16-9zM144 47l22-24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M46 132c0-7 10-9 13-2 3-7 13-5 13 2 0 10-13 18-13 18s-13-8-13-18z" stroke-width="2" stroke-linejoin="round"/>
      <path d="M138 118a10 10 0 0 1 20 0v8l4 5h-28l4-5v-8zM144 135a4 4 0 0 0 8 0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M98 78l-10 16h9l-4 14 13-18h-9l4-12z" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M22 92l5 5 11-11M31 92l5 5 11-11" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M112 174h22a7 7 0 0 0 1-13.9 9 9 0 0 0-17.2-2.2A6.5 6.5 0 0 0 112 174z" stroke-width="1.8" stroke-linejoin="round"/>
    `,
  },
  {
    id: 'geometry',
    name: 'Геометрія',
    svg: `
      <polygon points="44,22 66,58 22,58" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="146" cy="46" r="18" stroke-width="2"/>
      <circle cx="146" cy="46" r="6" stroke-width="1.6"/>
      <rect x="86" y="86" width="28" height="28" rx="4" transform="rotate(24 100 100)" stroke-width="2"/>
      <path d="M168 124h16M176 116v16" stroke-width="2" stroke-linecap="round"/>
      <path d="M20 112l12 12M32 112l-12 12" stroke-width="2" stroke-linecap="round"/>
      <polygon points="50,148 66,157 66,175 50,184 34,175 34,157" stroke-width="2" stroke-linejoin="round"/>
      <path d="M116 164c6-8 12 8 18 0s12 8 18 0" stroke-width="2" stroke-linecap="round"/>
      <circle cx="96" cy="36" r="3" fill="currentColor" stroke="none"/>
      <circle cx="118" cy="132" r="2.5" fill="currentColor" stroke="none"/>
    `,
  },
  {
    id: 'nature',
    name: 'Природа та листя',
    svg: `
      <path d="M30 58c0-20 16-34 32-34 0 20-14 34-32 34zM30 58l22-22" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="146" cy="44" r="11" stroke-width="2"/>
      <path d="M146 24v5M146 59v5M126 44h5M161 44h5M132 30l3.5 3.5M156.5 54.5l3.5 3.5M160 30l-3.5 3.5M135.5 54.5l-3.5 3.5" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="96" cy="112" r="4" stroke-width="1.8"/>
      <circle cx="96" cy="100" r="6" stroke-width="1.6"/>
      <circle cx="96" cy="124" r="6" stroke-width="1.6"/>
      <circle cx="84" cy="112" r="6" stroke-width="1.6"/>
      <circle cx="108" cy="112" r="6" stroke-width="1.6"/>
      <path d="M138 156c12-18 32-18 34-16-2 18-16 32-34 16zM138 156l20-10" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M40 132c-10 14-12 20-12 25a12 12 0 0 0 24 0c0-5-2-11-12-25z" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="76" cy="64" r="2" fill="currentColor" stroke="none"/>
      <circle cx="174" cy="96" r="2" fill="currentColor" stroke="none"/>
    `,
  },
  {
    id: 'coffee',
    name: 'Кава і чіл',
    svg: `
      <path d="M26 42h30v14a14 14 0 0 1-14 14h-2a14 14 0 0 1-14-14V42zM56 46h6a6 6 0 0 1 0 12h-6M34 32c0-4 4-4 4-8M44 32c0-4 4-4 4-8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M126 56v-8a18 18 0 0 1 36 0v8" stroke-width="2" stroke-linecap="round"/>
      <rect x="122" y="54" width="9" height="16" rx="4" stroke-width="2"/>
      <rect x="157" y="54" width="9" height="16" rx="4" stroke-width="2"/>
      <path d="M96 96v26a6 6 0 1 1-4-5.6V102l18-5v21a6 6 0 1 1-4-5.6V93l-10 3z" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="44" cy="148" r="18" stroke-width="2"/>
      <circle cx="44" cy="148" r="6" stroke-width="1.8"/>
      <circle cx="38" cy="138" r="1.5" fill="currentColor" stroke="none"/>
      <circle cx="52" cy="142" r="1.5" fill="currentColor" stroke="none"/>
      <circle cx="48" cy="158" r="1.5" fill="currentColor" stroke="none"/>
      <ellipse cx="148" cy="148" rx="14" ry="18" transform="rotate(30 148 148)" stroke-width="2"/>
      <path d="M140 135c6 8 6 18 16 26" stroke-width="1.8" stroke-linecap="round"/>
    `,
  },
  { id: 'none', name: 'Без патерну', svg: '' },
]

export const DEFAULT_BACKGROUND: BackgroundConfig = {
  enabled: false,
  presetId: 'classic',
  colors: ['#182b3a', '#1f4e5f', '#2c7a7b', '#1b3a4b'],
  patternId: 'space',
  opacity: 18,
  scale: 180,
  rotation: 0,
  blur: 70,
  iconMode: 'light',
  animate: true,
}

const STORAGE_KEY = 'tg-chat-background'

function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readStored(): BackgroundConfig {
  const fallback: BackgroundConfig = { ...DEFAULT_BACKGROUND, colors: [...DEFAULT_BACKGROUND.colors] as BackgroundConfig['colors'] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<BackgroundConfig>
    const colors = Array.isArray(parsed.colors) && parsed.colors.length === 4 && parsed.colors.every(isHex)
      ? (parsed.colors.map((color) => color.toLowerCase()) as BackgroundConfig['colors'])
      : fallback.colors
    const patternId = BACKGROUND_PATTERNS.some((pattern) => pattern.id === parsed.patternId)
      ? (parsed.patternId as string)
      : fallback.patternId
    return {
      enabled: Boolean(parsed.enabled),
      presetId: typeof parsed.presetId === 'string' ? parsed.presetId : fallback.presetId,
      colors,
      patternId,
      opacity: clamp(Number.isFinite(Number(parsed.opacity)) ? Number(parsed.opacity) : fallback.opacity, 0, 60),
      scale: clamp(Number.isFinite(Number(parsed.scale)) ? Number(parsed.scale) : fallback.scale, 90, 320),
      rotation: clamp(Number.isFinite(Number(parsed.rotation)) ? Number(parsed.rotation) : fallback.rotation, -45, 45),
      blur: clamp(Number.isFinite(Number(parsed.blur)) ? Number(parsed.blur) : fallback.blur, 35, 100),
      iconMode: parsed.iconMode === 'dark' ? 'dark' : 'light',
      animate: parsed.animate !== false,
    }
  } catch {
    return fallback
  }
}

export const backgroundState = reactive<BackgroundConfig>(readStored())

watch(
  backgroundState,
  (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
    } catch {
      /* ignore */
    }
  },
  { deep: true },
)

export function setBackgroundEnabled(enabled: boolean): void {
  backgroundState.enabled = enabled
}

export function setBackgroundPreset(id: string): void {
  const preset = BACKGROUND_PRESETS.find((item) => item.id === id)
  if (!preset) return
  backgroundState.presetId = preset.id
  backgroundState.colors = [...preset.colors] as BackgroundConfig['colors']
  backgroundState.iconMode = preset.iconMode
  backgroundState.enabled = true
}

export function setBackgroundColor(index: number, hex: string): void {
  if (index < 0 || index > 3 || !isHex(hex)) return
  backgroundState.colors[index] = hex.toLowerCase()
  backgroundState.presetId = 'custom'
  backgroundState.enabled = true
}

export function shuffleBackgroundColors(): void {
  const colors = [...backgroundState.colors]
  for (let i = colors.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[colors[i], colors[j]] = [colors[j], colors[i]]
  }
  backgroundState.colors = colors as BackgroundConfig['colors']
  backgroundState.enabled = true
}

export function setBackgroundPattern(id: string): void {
  if (!BACKGROUND_PATTERNS.some((pattern) => pattern.id === id)) return
  backgroundState.patternId = id
  backgroundState.enabled = true
}

export function setBackgroundIconMode(mode: BackgroundIconMode): void {
  backgroundState.iconMode = mode
  backgroundState.enabled = true
}

export function setBackgroundAnimate(animate: boolean): void {
  backgroundState.animate = animate
  backgroundState.enabled = true
}

export function updateBackgroundNumber(
  key: 'opacity' | 'scale' | 'rotation' | 'blur',
  value: number,
): void {
  if (!Number.isFinite(value)) return
  const limits: Record<typeof key, [number, number]> = {
    opacity: [0, 60],
    scale: [90, 320],
    rotation: [-45, 45],
    blur: [35, 100],
  }
  const [min, max] = limits[key]
  backgroundState[key] = clamp(Math.round(value), min, max)
  backgroundState.enabled = true
}

function hslToHex(h: number, s: number, l: number): string {
  const lightness = l / 100
  const a = (s * Math.min(lightness, 1 - lightness)) / 100
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const color = lightness - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)
    return Math.round(255 * color).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

export function randomizeBackground(): void {
  const baseHue = Math.floor(Math.random() * 360)
  const isLightTheme = Math.random() > 0.72
  if (isLightTheme) {
    backgroundState.colors = [
      hslToHex(baseHue, 55, 84),
      hslToHex((baseHue + 35) % 360, 60, 82),
      hslToHex((baseHue + 75) % 360, 50, 86),
      hslToHex((baseHue + 130) % 360, 55, 80),
    ]
    backgroundState.iconMode = 'dark'
  } else {
    backgroundState.colors = [
      hslToHex(baseHue, 55, 16),
      hslToHex((baseHue + 30) % 360, 62, 26),
      hslToHex((baseHue + 65) % 360, 58, 34),
      hslToHex((baseHue + 110) % 360, 52, 22),
    ]
    backgroundState.iconMode = 'light'
  }
  const realPatterns = BACKGROUND_PATTERNS.filter((pattern) => pattern.id !== 'none')
  backgroundState.patternId = realPatterns[Math.floor(Math.random() * realPatterns.length)].id
  backgroundState.presetId = 'custom'
  backgroundState.opacity = Math.floor(12 + Math.random() * 18)
  backgroundState.scale = Math.floor((140 + Math.random() * 120) / 2) * 2
  backgroundState.rotation = Math.floor(-25 + Math.random() * 50)
  backgroundState.enabled = true
}

export function resetBackground(): void {
  Object.assign(backgroundState, {
    ...DEFAULT_BACKGROUND,
    colors: [...DEFAULT_BACKGROUND.colors] as BackgroundConfig['colors'],
  })
}

interface MarkupOptions {
  isPreview?: boolean
  time?: number
  idPrefix?: string
}

/** SVG markup without the outer <svg> tag, suitable for v-html inside a live SVG element. */
export function buildBackgroundSvgInner(config: BackgroundConfig, options: MarkupOptions = {}): string {
  const { isPreview = false, time = 0, idPrefix = 'tgBg' } = options
  const patternObj = BACKGROUND_PATTERNS.find((pattern) => pattern.id === config.patternId) ?? BACKGROUND_PATTERNS[0]
  const iconColor = config.iconMode === 'light' ? '#ffffff' : '#000000'
  const op = (config.opacity / 100).toFixed(2)
  const rPercent = Math.round(45 + config.blur * 0.55)

  const pts = [
    { cx: 18, cy: 18 },
    { cx: 82, cy: 20 },
    { cx: 22, cy: 84 },
    { cx: 84, cy: 82 },
  ]

  if (isPreview && config.animate) {
    pts[0].cx = 18 + Math.sin(time * 0.7) * 14
    pts[0].cy = 20 + Math.cos(time * 0.6) * 12
    pts[1].cx = 82 + Math.cos(time * 0.55) * 13
    pts[1].cy = 22 + Math.sin(time * 0.75) * 14
    pts[2].cx = 22 + Math.sin(time * 0.65 + 2) * 15
    pts[2].cy = 82 + Math.cos(time * 0.5 + 1) * 12
    pts[3].cx = 80 + Math.cos(time * 0.6 + 3) * 13
    pts[3].cy = 80 + Math.sin(time * 0.7 + 2) * 14
  }

  const gradientsDef = config.colors
    .map(
      (hex, index) => `
        <radialGradient id="${idPrefix}Grad${index}" cx="${pts[index].cx.toFixed(1)}%" cy="${pts[index].cy.toFixed(1)}%" r="${rPercent}%">
            <stop offset="0%" stop-color="${hex}" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="${hex}" stop-opacity="0"/>
        </radialGradient>`,
    )
    .join('')

  const patternScale = (config.scale / 200).toFixed(3)
  const hasPattern = patternObj.id !== 'none' && config.opacity > 0

  const patternDef = hasPattern
    ? `
        <pattern id="${idPrefix}Pattern" width="200" height="200" patternUnits="userSpaceOnUse" patternTransform="rotate(${config.rotation}) scale(${patternScale})">
            <g fill="none" stroke="${iconColor}" color="${iconColor}" stroke-opacity="${op}">
                ${patternObj.svg}
            </g>
        </pattern>`
    : ''

  const patternRect = hasPattern ? `<rect width="100%" height="100%" fill="url(#${idPrefix}Pattern)"/>` : ''

  return `
    <defs>${gradientsDef}${patternDef}
    </defs>
    <rect width="100%" height="100%" fill="${config.colors[0]}"/>
    <rect width="100%" height="100%" fill="url(#${idPrefix}Grad0)"/>
    <rect width="100%" height="100%" fill="url(#${idPrefix}Grad1)"/>
    <rect width="100%" height="100%" fill="url(#${idPrefix}Grad2)"/>
    <rect width="100%" height="100%" fill="url(#${idPrefix}Grad3)"/>
    ${patternRect}`
}

export function buildBackgroundSvg(
  config: BackgroundConfig,
  width = 1920,
  height = 1080,
  idPrefix = 'tgExport',
): string {
  const inner = buildBackgroundSvgInner(config, { idPrefix })
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inner}
</svg>`
}
