/** What a dated goal needs each month, counting months as the engine does; null without a date or a target. */
export function goalNeed(goal: { target?: number; allocated?: number; targetDate?: string }, today: string): number | null {
  if (!goal.targetDate || !goal.target) return null
  const month = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))
  const left = Math.max(0, goal.target - (goal.allocated ?? 0)), months = Math.max(1, month(goal.targetDate) - month(today))
  return Math.ceil(left / months)
}
