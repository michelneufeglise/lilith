import type { SpendInfo } from '@shared/types'

/**
 * The month's budget as a moon: full at the start of the month, waning as credits
 * are spent. Max API credits refill monthly, so the lunar cycle fits.
 */
export function MoonMeter({ spend }: { spend: SpendInfo }) {
  const left = Math.max(0, spend.budgetUsd - spend.spentUsd)
  const f = spend.budgetUsd > 0 ? Math.min(1, left / spend.budgetUsd) : 0
  const r = 9
  const x = r * (1 - 2 * f)
  const lit = `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} A ${Math.abs(x)} ${r} 0 0 ${f > 0.5 ? 1 : 0} 0 ${-r} Z`
  const low = f < 0.15
  return (
    <div className={`moon ${low ? 'moon-low' : ''}`} title={`$${spend.spentUsd.toFixed(2)} of $${spend.budgetUsd.toFixed(2)} used in ${spend.month} (estimated)`}>
      <svg viewBox="-11 -11 22 22" width="22" height="22" aria-hidden="true">
        <circle r={r} className="moon-shadow" />
        {f > 0.005 && <path d={lit} className="moon-lit" />}
      </svg>
      <span>${left.toFixed(2)} left this month</span>
    </div>
  )
}
