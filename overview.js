/* Trip overview and responsive header measurements. */
function computeHomeFuelStats(entries, expenseItems) {
  const finite = v => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v));
  const positive = v => finite(v) && Number(v) > 0;
  const vehicles = new Map();
  entries.forEach(l => {
    if (!finite(l.odometer) || Number(l.odometer) < 0) return;
    const key = String(l.vehicleId || l.vehicleName || 'unknown');
    if (!vehicles.has(key)) vehicles.set(key,{min:Infinity,max:-Infinity,fills:new Map()});
    const v = vehicles.get(key), odo = Number(l.odometer);
    v.min = Math.min(v.min,odo); v.max = Math.max(v.max,odo);
    if (positive(l.fuelLitres)) v.fills.set(odo,(v.fills.get(odo)||0)+Number(l.fuelLitres));
  });
  let distance = 0, fillDistance = 0, fillLitres = 0;
  vehicles.forEach(v => {
    distance += Math.max(0,v.max-v.min);
    const fills = [...v.fills].sort((a,b) => a[0]-b[0]);
    if (fills.length < 2) return;
    fillDistance += fills[fills.length-1][0]-fills[0][0];
    // The first fill establishes the starting point for the estimate.
    fillLitres += fills.slice(1).reduce((n,f) => n+f[1],0);
  });
  const purchases = [
    ...entries.filter(l => positive(l.fuelLitres)).map(l => ({litres:l.fuelLitres,amount:l.amount,rate:l.ratePerL})),
    ...expenseItems.filter(e => e.category === 'Fuel').map(e => ({litres:e.litres,amount:e.amount,rate:e.rate}))
  ];
  let litres = 0, pricedLitres = 0, pricedCost = 0;
  purchases.forEach(p => {
    if (!positive(p.litres)) return;
    const volume = Number(p.litres);
    litres += volume;
    const cost = positive(p.amount) ? Number(p.amount) : positive(p.rate) ? Number(p.rate)*volume : null;
    if (cost != null) { pricedLitres += volume; pricedCost += cost; }
  });
  const fuelSpent = entries.reduce((n,l) => n+(positive(l.amount) ? Number(l.amount) : 0),0) +
    expenseItems.filter(e => e.category === 'Fuel').reduce((n,e) => n+(positive(e.amount) ? Number(e.amount) : 0),0);
  return {
    distanceKm:distance > 0 ? distance : null,
    litres:litres > 0 ? litres : null,
    avgPrice:pricedLitres > 0 ? pricedCost/pricedLitres : null,
    l100:fillDistance > 0 && fillLitres > 0 ? fillLitres/fillDistance*100 : null,
    fuelSpent
  };
}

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
  const stats = computeHomeFuelStats(logs,book.items);
  byId('homeL100').textContent = stats.l100 == null ? '—' : stats.l100.toFixed(1)+' L/100 km';
  byId('homeAvgPrice').textContent = stats.avgPrice == null ? '—' : '$'+stats.avgPrice.toFixed(3)+'/L';
  byId('homeLitres').textContent = stats.litres == null ? '—' : stats.litres.toFixed(1)+' L';
  byId('homeDistance').textContent = stats.distanceKm == null ? '—' : stats.distanceKm.toLocaleString('en-AU',{maximumFractionDigits:1})+' km';
  byId('homeFuelSpent').textContent = money(stats.fuelSpent);
  const totals = new Map(book.categories.map(c => [c,0]));
  totals.set('Fuel',fuel.reduce((n,l) => n+l.amount,0));
  book.items.forEach(e => totals.set(e.category,(totals.get(e.category)||0)+Number(e.amount)));
  byId('homeCategories').innerHTML = [...totals].map(([c,n]) =>
    '<div class="exp-group"><span>'+esc(c)+'</span><strong>'+money(n)+'</strong></div>').join('');
  const recent = [...book.items.map(e => ({date:e.date,name:e.merchant,category:e.category,amount:e.amount})),
    ...fuel.map(l => ({date:l.date,name:l.location,category:'Fuel',amount:l.amount}))]
    .map(e => ({...e,sort:/^\d{1,2}\//.test(e.date) ? e.date.split('/').reverse().map(x=>x.padStart(2,'0')).join('-') : e.date}))
    .sort((a,b) => String(b.sort).localeCompare(String(a.sort))).slice(0,5);
  byId('homeRecent').innerHTML = recent.length ? recent.map(e =>
    '<div class="exp-entry"><div><strong>'+esc(e.name)+'</strong><small>'+esc(e.category)+' · '+esc(e.date)+'</small></div><strong>'+money(e.amount)+'</strong></div>').join('') :
    '<p class="exp-hint">No expenses yet. Scan a receipt or add your first expense.</p>';
};
function openTripExpenses(scan) {
  switchTab('expenses');
  document.getElementById(scan ? 'exp-scan' : 'exp-manual').click();
}
function setupResponsiveLayout() {
  const header = document.querySelector('.header');
  const measure = () => {
    if (header) document.documentElement.style.setProperty('--header-height',header.getBoundingClientRect().height+'px');
    const vv = window.visualViewport, focus = document.activeElement;
    const typing = focus && (focus.matches('input:not([type=checkbox]):not([type=range]):not([type=file]),textarea,select'));
    document.body.classList.toggle('keyboard-open',Boolean(vv && typing && window.innerHeight-vv.height > 140));
  };
  if (window.ResizeObserver && header) new ResizeObserver(measure).observe(header);
  window.addEventListener('resize',measure);
  window.visualViewport?.addEventListener('resize',measure);
  document.addEventListener('focusin',measure);
  document.addEventListener('focusout',() => setTimeout(measure,0));
  measure();
}
setupResponsiveLayout();
if (window.fuelReady) window.renderTripOverview();
else document.addEventListener('fuel-ready',window.renderTripOverview,{once:true});
