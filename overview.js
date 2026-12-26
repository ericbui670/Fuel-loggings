/* Refresh the trip overview alongside the existing budget rendering. */
window.renderTripOverview = function () {
  const title = document.getElementById('overviewName');
  if (!title) return;
  const trip = getActiveTrip();
  const budget = getBudgetForTrip(trip.id);
  const spent = logs.reduce((n,l) => n + (Number(l.amount) || 0), 0) +
    (typeof ExpenseBook === 'undefined' ? 0 : ExpenseBook.sum());
  const currency = n => new Intl.NumberFormat('en-AU', {style:'currency',currency:'AUD'}).format(n);
  title.textContent = trip.name;
  document.getElementById('overviewSpent').textContent = currency(spent);
  const hasBudget = budget && budget.enabled && budget.amount > 0;
  const left = hasBudget ? budget.amount - spent : null;
  document.getElementById('overviewLeft').textContent = hasBudget ? currency(left) : 'Set a budget';
  document.getElementById('overviewLeftLabel').textContent = hasBudget && left < 0 ? 'Over budget' : 'Budget remaining';
  document.getElementById('overviewTrack').hidden = !hasBudget;
  document.getElementById('overviewFill').style.width = (hasBudget ? Math.min(100,Math.max(0,spent / budget.amount * 100)) : 0) + '%';
};
function openTripExpenses(scan) {
  switchTab('expenses');
  if (scan) document.getElementById('exp-scan').click();
  else document.getElementById('exp-manual').click();
}
if (window.fuelReady) window.renderTripOverview();
else document.addEventListener('fuel-ready', window.renderTripOverview, {once:true});
