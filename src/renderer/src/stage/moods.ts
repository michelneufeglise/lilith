import type { Mood } from '@shared/types'

/** Two colours per mood: the orb's deep body and its luminous rim. */
export const MOOD_COLORS: Record<Mood, [string, string]> = {
  neutral: ['#6E5BD8', '#D9CCFF'],
  happy: ['#E0789A', '#FFD9A0'],
  thinking: ['#3D6BE0', '#9FE3FF'],
  curious: ['#2BA89A', '#C6FFE9'],
  concerned: ['#C77B2E', '#FFD08A'],
  sad: ['#2C3E8C', '#8FA8E8'],
  excited: ['#D93DB5', '#FFB3E6'],
  playful: ['#8A4FE0', '#F5FF9E'],
  wondering: ['#4B5BD6', '#E2D4FF'],
  surprised: ['#E0A23D', '#FFF3B8'],
  loving: ['#E0507E', '#FFC6DA'],
  shy: ['#C76AA8', '#FFD6EC'],
  sleepy: ['#3A3F7A', '#B9C2F2'],
  annoyed: ['#B8432E', '#FFB08A'],
  guarded: ['#5A6270', '#C9D2DE'],
  angry: ['#A3261B', '#FF9C7A'],
  skeptical: ['#7A6A4A', '#E6D6A8'],
  afraid: ['#4A3F8C', '#C8BCF5'],
  proud: ['#B08A2E', '#FFE3A0'],
  suspicious: ['#5C4A6E', '#D6C2E8'],
  tearful: ['#355A9A', '#A8C6F0'],
  determined: ['#8C3A2A', '#F5B49A'],
  disgusted: ['#5E7A2E', '#D4E8A0'],
  bored: ['#5E5E66', '#C8C8D0'],
  peaceful: ['#3E8C7A', '#BDEBDD'],
  confused: ['#7A5AB0', '#DCCBFA'],
  pained: ['#6E2A3A', '#E8A8B8'],
  awestruck: ['#C08A2E', '#FFF0C0']
}

/** What Lilith is doing right now; drives motion. */
export type Activity = 'asleep' | 'idle' | 'listening' | 'thinking' | 'speaking'

/**
 * Her colours right now: deep red while she thinks, calm blue while she rests, and her
 * mood's colours while she listens or speaks. The stages blend smoothly between them.
 */
export const STATE_COLORS = {
  idle: ['#2F5BE8', '#A8CBFF'],
  thinking: ['#D7263D', '#FFB3A1']
} satisfies Partial<Record<Activity, [string, string]>>

export function colorsFor(activity: Activity, mood: Mood): [string, string] {
  if (activity === 'thinking') return STATE_COLORS.thinking
  if (activity === 'idle' || activity === 'asleep') return STATE_COLORS.idle
  return MOOD_COLORS[mood] ?? MOOD_COLORS.neutral
}
