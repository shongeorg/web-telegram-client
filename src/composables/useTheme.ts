export type ThemeName = 'light' | 'dracula'

const STORAGE_KEY = 'tg-theme'

function readStoredTheme(): ThemeName {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    if (value === 'dracula' || value === 'light') return value
  } catch {
    /* ignore */
  }
  return 'light'
}

function applyTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme === 'dracula' ? 'dark' : 'light'
}

export function initTheme(): ThemeName {
  const theme = readStoredTheme()
  applyTheme(theme)
  return theme
}

export function getTheme(): ThemeName {
  const current = document.documentElement.dataset.theme
  return current === 'dracula' ? 'dracula' : 'light'
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function setTheme(theme: ThemeName): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    /* ignore */
  }
  applyTheme(theme)
}

export function toggleTheme(): ThemeName {
  const next: ThemeName = getTheme() === 'dracula' ? 'light' : 'dracula'
  const apply = () => setTheme(next)

  // View Transitions API for a smooth theme switch; respect reduced motion.
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> }
  }
  if (!prefersReducedMotion() && typeof doc.startViewTransition === 'function') {
    doc.startViewTransition(apply)
  } else {
    apply()
  }
  return next
}
