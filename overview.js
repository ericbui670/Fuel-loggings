window.renderTripOverview = function () {
  const title = document.getElementById('overviewName');
  if (!title) return;
  const trip = getActiveTrip(), budget = getBudgetForTrip(trip.id);
  const book = typeof ExpenseBook === 'undefined' ? {items:[],categories:[]} : ExpenseBook.read();
  const fuel = logs.filter(l => Number.isFinite(l.amount));
  const spent = fuel.reduce((n,l) => n+l.amount,0) + book.items.reduce((n,e) => n+(Number(e.amount)||0),0);
  const money = n => new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(n);
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const byId = id => document.getElementById(id);
  const hour = new Date().getHours();
  byId('homeGreeting').textContent = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  title.textContent = trip.name;
  byId('overviewSpent').textContent = money(spent);
  const hasBudget = budget && budget.enabled && budget.amount > 0;
  const left = hasBudget ? budget.amount-spent : null;
  byId('overviewLeft').textContent = hasBudget ? money(left) : 'Set a budget';
  byId('overviewLeftLabel').textContent = hasBudget && left < 0 ? 'Over budget' : 'Budget remaining';
  byId('overviewTrack').hidden = !hasBudget;
  byId('overviewFill').style.width = (hasBudget ? Math.min(100,Math.max(0,spent/budget.amount*100)) : 0)+'%';
  const totals = new Map(book.categories.map(c => [c,0]));
  totals.set('Fuel',fuel.reduce((n,l) => n+l.amount,0));
  book.items.forEach(e => totals.set(e.category,(totals.get(e.category)||0)+Number(e.amount)));
  byId('homeCategories').innerHTML = [...totals].map(([c,n]) =>
    '<div class="exp-group"><span>'+esc(c)+'</span><strong>'+money(n)+'</strong></div>').join('');
  const recent = [...book.items.map(e => ({date:e.date,name:e.merchant,category:e.category,amount:e.amount})),
    ...fuel.map(l => ({date:l.date,name:l.location,category:'Fuel',amount:l.amount}))]
    .map(e => ({...e,sort:/^\d{1,2}\//.test(e.date) ? e.date.split('/').reverse().join('-') : e.date}))
    .sort((a,b) => String(b.sort).localeCompare(String(a.sort))).slice(0,5);
  byId('homeRecent').innerHTML = recent.length ? recent.map(e =>
    '<div class="exp-entry"><div><strong>'+esc(e.name)+'</strong><small>'+esc(e.category)+' · '+esc(e.date)+'</small></div><strong>'+money(e.amount)+'</strong></div>').join('') :
    '<p class="exp-hint">No expenses yet. Scan a receipt or add your first expense.</p>';
};
function openTripExpenses(scan) {
  switchTab('expenses');
  document.getElementById(scan ? 'exp-scan' : 'exp-manual').click();
}
if (window.fuelReady) window.renderTripOverview();
else document.addEventListener('fuel-ready',window.renderTripOverview,{once:true});
