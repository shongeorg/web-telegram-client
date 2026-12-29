const GRADIENTS = [
  'linear-gradient(135deg, #3ab6f5 0%, #1673c9 100%)',
  'linear-gradient(135deg, #7c6cf6 0%, #4b3fd6 100%)',
  'linear-gradient(135deg, #2fc7b6 0%, #128d96 100%)',
  'linear-gradient(135deg, #f39a4a 0%, #db6a2b 100%)',
  'linear-gradient(135deg, #f26f9c 0%, #c93b78 100%)',
  'linear-gradient(135deg, #59b75c 0%, #2c8a52 100%)',
  'linear-gradient(135deg, #5b9df5 0%, #3457c9 100%)',
  'linear-gradient(135deg, #e4a23a 0%, #bd6d16 100%)',
]

/** Stable gradient for avatars, seeded by peer id. */
export function avatarGradient(seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) % 9973
  return GRADIENTS[Math.abs(hash) % GRADIENTS.length]
}

/** Up to two initials from a display name. */
export function initialsOf(name: string): string {
  const words = name
    .replace(/^@/, '')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return 'T'
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase('uk')
  return (words[0][0] + words[1][0]).toLocaleUpperCase('uk')
}
