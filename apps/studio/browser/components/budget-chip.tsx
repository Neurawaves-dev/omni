/** The budget left, in the top bar: the amount at a glance, the detail in a panel. */
import { formatCap, formatLeftUsd, formatSpentUsd, formatUsd } from '../money.ts';
import { budgetStore, formatLeft, remainingShare, remainingUsd } from '../session.ts';
import { useStore } from '../store.ts';
import { WalletIcon } from './icons.tsx';
import { Popover } from './popover.tsx';

export function BudgetChip() {
  const { budget, hold } = useStore(budgetStore);
  if (budget === null) {
    return (
      <span class="btn btn-ghost budget-chip" aria-hidden="true">
        <WalletIcon />
      </span>
    );
  }
  const left = remainingUsd(budget);
  const share = remainingShare(budget);
  const low = share < 0.2;
  const empty = left <= 0;
  const state = empty ? 'The budget is used up' : low ? 'The budget is running low' : 'Budget';
  return (
    <Popover
      label="Budget"
      buttonLabel={`${state}: ${formatLeft(budget)} left. Open the details.`}
      buttonClass="btn btn-ghost budget-chip"
      button={
        <>
          <WalletIcon />
          <span class="budget-amount num" data-low={low} data-empty={empty}>
            {formatLeft(budget)}
            <span class="budget-left"> left</span>
          </span>
        </>
      }
    >
      {() => (
        <div class="budget-panel">
          <p class="pop-title">Budget</p>
          <div class="budget-row">
            <span>Your limit</span>
            <span class="num">
              {formatSpentUsd(budget.user.spentUsd)} of {formatCap(budget.user.capUsd)}
            </span>
          </div>
          <span class="meter" data-low={low} data-empty={empty} style={{ '--fill': `${(share * 100).toFixed(1)}%` }}>
            <i />
          </span>
          <div class="budget-row">
            <span>Whole studio</span>
            <span class="num">{formatLeftUsd(budget.studio.remainingUsd)} left</span>
          </div>
          {hold !== null && (
            <p class="hint">
              {formatUsd(hold)} of your limit is held for the call that is open. What it does not use is given back when
              it ends.
            </p>
          )}{' '}
          <p class="hint">
            Every lesson turn costs a little: the tutor's words and the voice. The limit is enforced on the server.
          </p>
        </div>
      )}
    </Popover>
  );
}
