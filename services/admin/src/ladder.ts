/** Live-ops spec, Sanction guidelines: one ladder per offence; offences expire after 180 days. */
export type Step = { kind: 'warning' | 'mute' | 'ranked_ban' | 'name_reset' | 'temp_ban' | 'perm_ban' | 'purchase_block'; days?: number; hours?: number; extra?: string };

export const OFFENCES: Record<string, { en: string; steps: Step[] }> = {
  spam: { en: 'Spam or flooding', steps: [{ kind: 'warning' }, { kind: 'mute', hours: 1 }, { kind: 'mute', hours: 24 }, { kind: 'mute', days: 7 }] },
  harassment: { en: 'Insults and harassment', steps: [{ kind: 'warning' }, { kind: 'mute', hours: 24 }, { kind: 'mute', days: 7 }, { kind: 'temp_ban', days: 7 }] },
  hate: { en: 'Hate speech', steps: [{ kind: 'mute', days: 7 }, { kind: 'temp_ban', days: 7 }, { kind: 'temp_ban', days: 30 }, { kind: 'perm_ban' }] },
  sexual: { en: 'Sexual content', steps: [{ kind: 'mute', days: 7 }, { kind: 'temp_ban', days: 7 }, { kind: 'temp_ban', days: 30 }, { kind: 'perm_ban' }] },
  personal_info: { en: "Sharing someone else's personal information", steps: [{ kind: 'mute', days: 7, extra: 'delete messages' }, { kind: 'temp_ban', days: 30 }, { kind: 'perm_ban' }] },
  threats: { en: 'Threats of violence', steps: [{ kind: 'temp_ban', days: 30 }, { kind: 'perm_ban' }] },
  child_safety: { en: 'Sexual content involving a minor, or grooming', steps: [{ kind: 'perm_ban', extra: 'preserve evidence and escalate per the Privacy spec' }] },
  offensive_name: { en: 'Offensive display name or clan name', steps: [{ kind: 'name_reset' }, { kind: 'name_reset', extra: 'and mute 24 hours' }, { kind: 'temp_ban', days: 7 }] },
  cheating: { en: 'Cheating (confirmed by replay)', steps: [{ kind: 'ranked_ban', days: 14, extra: 'void results' }, { kind: 'temp_ban', days: 30 }, { kind: 'perm_ban' }] },
  win_trading: { en: 'Win trading or rating abuse', steps: [{ kind: 'ranked_ban', days: 30, extra: 'reset LP to Bronze III' }, { kind: 'ranked_ban', extra: 'permanent' }] },
  leaving: { en: 'Leaving Ranked races on purpose', steps: [{ kind: 'warning' }, { kind: 'ranked_ban', hours: 24 }, { kind: 'ranked_ban', days: 7 }] },
  ban_evasion: { en: 'Ban evasion with a new account', steps: [{ kind: 'perm_ban', extra: 'extend the original ban by its full length' }] },
  payment_fraud: { en: 'Payment fraud or chargeback abuse', steps: [{ kind: 'purchase_block' }, { kind: 'perm_ban' }] },
};

/** Report reason to the offence ladder it most often maps to. */
export const REASON_TO_OFFENCE: Record<string, string> = {
  spam: 'spam',
  harassment: 'harassment',
  insults: 'harassment',
  hate: 'hate',
  sexual: 'sexual',
  personal_info: 'personal_info',
  threats: 'threats',
  self_harm: 'harassment',
  child_safety: 'child_safety',
  grooming: 'child_safety',
  offensive_name: 'offensive_name',
  cheating: 'cheating',
  other: 'spam',
};

/** Player-facing reasons a moderator picks from (the player sees the list text). */
export const DECISION_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'personal_info', 'threats', 'child_safety', 'offensive_name', 'cheating', 'win_trading', 'leaving', 'ban_evasion', 'payment_fraud', 'other'] as const;

export function stepMs(s: Step): number | undefined {
  if (s.days) return s.days * 86400000;
  if (s.hours) return s.hours * 3600000;
  return undefined;
}

export function suggest(offence: string, priorCount: number): Step | null {
  const l = OFFENCES[offence];
  if (!l) return null;
  return l.steps[Math.min(priorCount, l.steps.length - 1)] ?? null;
}
