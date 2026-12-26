/* Trip expenses. Stored separately from odometer logs to keep existing trips intact. */
const ExpenseBook = (() => {
  const defaults = ['Fuel','Food & Drinks','Entertainment','Accommodation','Shopping'];
  const key = () => 'fuellog_expenses_v1_' + getActiveTrip().id;
  const read = () => {
    try {
      const value = JSON.parse(appStorage.getItem(key()));
      if (value && Array.isArray(value.items) && Array.isArray(value.categories)) return value;
    } catch (_) {}
    return {categories: [...defaults], items: []};
  };
  const write = value => appStorage.setItem(key(), JSON.stringify(value));
  const fuelLogs = () => read().items.filter(e => e.category === 'Fuel').map(e => ({
    location:e.merchant, date:e.date, fuelLitres:Number(e.litres) || 0,
    ratePerL:Number(e.rate) || null, amount:Number(e.amount) || 0, fuelType:'Expense'
  }));
  const sum = () => read().items.reduce((n,e) => n + (Number(e.amount) || 0), 0);
  const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => '$' + Number(n || 0).toFixed(2);
  let editing = null, scanBusy = false;
  const el = id => document.getElementById('exp-' + id);
  function render() {
    const book = read(), fuel = logs.filter(l => Number.isFinite(l.amount));
    const fuelTotal = fuel.reduce((n,l) => n + l.amount, 0);
    const spent = fuelTotal + sum(), budget = getBudgetForTrip(getActiveTrip().id);
    el('spent').textContent = money(spent);
    el('left').textContent = budget && budget.enabled && budget.amount ? money(budget.amount - spent) : 'No budget set';
    el('trip').textContent = getActiveTrip().name;
    const totals = new Map(book.categories.map(c => [c,0]));
    totals.set('Fuel', fuelTotal);
    book.items.forEach(e => totals.set(e.category, (totals.get(e.category) || 0) + e.amount));
    el('groups').innerHTML = [...totals].map(([c,n]) => '<div class="exp-group"><span>'+escape(c)+'</span><strong>'+money(n)+'</strong></div>').join('');
    const filter = el('filter'), selected = filter.value;
    filter.innerHTML = '<option value="">All categories</option>' + book.categories.map(c =>
      '<option value="'+escape(c)+'">'+escape(c)+'</option>').join('');
    if (book.categories.includes(selected)) filter.value = selected;
    const chosen = filter.value;
    const rows = book.items.filter(e => !chosen || e.category === chosen).map(e => '<div class="exp-entry"><div><strong>'+escape(e.merchant)+'</strong><small>'+escape(e.category)+' · '+escape(e.date)+(e.litres != null ? ' · '+escape(e.litres)+' L' : '')+'</small></div><div><strong>'+money(e.amount)+'</strong><button type="button" data-edit="'+escape(e.id)+'">Edit</button></div></div>');
    const linked = logs.filter(l => Number.isFinite(l.amount) && (!chosen || chosen === 'Fuel')).map(l =>
      '<div class="exp-entry"><div><strong>'+escape(l.location)+'</strong><small>Fuel · '+escape(l.date)+' · Fuel log</small></div><div><strong>'+money(l.amount)+'</strong><button type="button" data-fuel="'+escape(l.id)+'">Edit log</button></div></div>');
    el('items').innerHTML = [...rows,...linked].join('') || '<p class="exp-hint">No extra expenses yet. Fuel logs appear in your totals automatically.</p>';
    el('items').querySelectorAll('[data-fuel]').forEach(b => b.onclick = () => {
      const log = logs.find(l => String(l.id) === b.dataset.fuel);
      if (log) startEdit(log.id);
    });
    el('items').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => open(b.dataset.edit));
  }
  function categories(selected) {
    el('category').innerHTML = read().categories.map(c => '<option value="'+escape(c)+'">'+escape(c)+'</option>').join('');
    const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Select a category'; el('category').prepend(placeholder);
    if (selected && read().categories.includes(selected)) el('category').value = selected;
    fuelFields();
  }
  function fuelFields() { el('fuel-fields').hidden = el('category').value !== 'Fuel'; }
  function open(id) {
    editing = id || null;
    const e = read().items.find(x => x.id === id);
    el('form').reset();
    el('date').value = e?.date || new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
    el('merchant').value = e?.merchant || '';
    el('amount').value = e?.amount ?? '';
    el('litres').value = e?.litres ?? '';
    el('rate').value = e?.rate ?? '';
    el('notes').value = e?.notes || '';
    categories(e?.category);
    el('delete').hidden = !e;
    el('editor').hidden = false;
    el('editor').scrollIntoView({block:'nearest',behavior:'smooth'});
  }
  function close() { el('editor').hidden = true; editing = null; }
  function addCategory() {
    const name = el('custom-name').value.trim().replace(/\s+/g,' ');
    if (!name || name.length > 45) { el('message').textContent = 'Enter a category name up to 45 characters.'; return; }
    const b = read(), match = b.categories.find(c => c.toLowerCase() === name.toLowerCase());
    if (!match) { b.categories.push(name); write(b); }
    categories(match || name);
    el('custom').hidden = true; el('custom-name').value = ''; el('message').textContent = '';
  }
  async function save(ev) {
    ev.preventDefault();
    const amount = Number(el('amount').value), category = el('category').value;
    if (!Number.isFinite(amount) || amount <= 0 || !el('merchant').value.trim() || !el('date').value) return;
    const litres = category === 'Fuel' && el('litres').value ? Number(el('litres').value) : null;
    const rate = category === 'Fuel' && el('rate').value ? Number(el('rate').value) : null;
    if ((litres != null && litres <= 0) || (rate != null && rate <= 0)) { el('message').textContent = 'Fuel quantities must be positive.'; return; }
    if (litres && rate && Math.abs(litres * rate - amount) > 0.05 &&
        !(await showConfirmModal({title:'Check fuel total',message:'Litres × price differs from the total. Save the receipt total anyway?',confirmText:'SAVE TOTAL',danger:false}))) return;
    const b = read();
    const entry = {id: editing || (Date.now()+'-'+Math.random().toString(36).slice(2)), date:el('date').value,
      merchant:el('merchant').value.trim(), amount:Math.round(amount*100)/100, category, litres, rate, notes:el('notes').value.trim()};
    const i = b.items.findIndex(x => x.id === entry.id);
    if (i < 0) b.items.push(entry); else b.items[i] = entry;
    write(b); currentSummary = null; close(); render(); renderBudgetBar(); showToast('Expense saved');
  }
  async function remove() {
    if (!editing || !(await showConfirmModal({title:'Delete expense?',message:'This expense will be removed from the trip.',confirmText:'DELETE'}))) return;
    const b = read(); b.items = b.items.filter(x => x.id !== editing); write(b);
    currentSummary = null; close(); render(); renderBudgetBar(); showToast('Expense deleted');
  }
  function loadOCR() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((resolve,reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = () => resolve(window.Tesseract); s.onerror = () => reject(new Error('Scanner could not load. Check your connection.'));
      document.head.appendChild(s);
    });
  }
  function extract(text) {
    const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const totalLines = lines.filter(x => /\b(grand\s*total|amount\s*(paid|due)|total\s*(paid|due)?|eftpos)\b/i.test(x) && !/sub\s*total|total\s*(litres|volume|saving)/i.test(x));
    const amounts = s => [...s.matchAll(/\$?\s*(\d{1,6}[.,]\d{2})\b/g)].map(m => Number(m[1].replace(',','.')));
    let total = null;
    for (const line of totalLines) { const a = amounts(line); if (a.length) total = a[a.length-1]; }
    const lm = text.match(/\b(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:litres?|liters?|L)\b/i);
    const rm = text.match(/(?:\$\s*(\d+[.,]\d{2,3})\s*\/\s*L\b|(?:price\s*\/\s*L|per\s*litre)\s*[:$ ]*(\d+[.,]\d{2,3}))/i);
    const cents = text.match(/(\d{2,3}[.,]\d)\s*(?:c|¢)\s*\/\s*L\b/i);
    const dm = text.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\b/);
    return {merchant:lines.find(x => /[a-z]{3}/i.test(x)) || '', total, litres:lm ? Number(lm[1].replace(',','.')) : null,
      rate:rm ? Number((rm[1] || rm[2]).replace(',','.')) : cents ? Number(cents[1].replace(',','.')) / 100 : null,
      date:dm ? dm[3]+'-'+dm[2].padStart(2,'0')+'-'+dm[1].padStart(2,'0') : null};
  }
  async function scan(file) {
    if (!file || scanBusy) return;
    scanBusy = true; const tripId = getActiveTrip().id;
    el('status').textContent = 'Reading receipt… First scan needs internet to download the scanner.';
    let worker;
    try {
      const t = await loadOCR();
      worker = await t.createWorker('eng', 1, {logger:m => {
        if (m.status === 'recognizing text') el('status').textContent = 'Reading receipt… '+Math.round(m.progress*100)+'%';
      }});
      const result = await worker.recognize(file);
      if (getActiveTrip().id !== tripId) throw new Error('Trip changed. Please scan again.');
      const p = extract(result.data.text);
      open();
      el('merchant').value = p.merchant;
      if (p.total != null) el('amount').value = p.total;
      if (p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && !isNaN(Date.parse(p.date))) el('date').value = p.date;
      el('litres').value = p.litres ?? ''; el('rate').value = p.rate ?? '';
      // Category is always chosen by the user after scanning.
      el('category').selectedIndex = -1; fuelFields();
      el('status').textContent = 'Receipt read. Check the details and select a category before saving.';
    } catch (err) { el('status').textContent = err.message || 'Could not scan. You can add the expense manually.'; }
    finally { if (worker) await worker.terminate(); scanBusy = false; el('scan').value = ''; }
  }
  function exportRows() {
    return [...logs.filter(l => Number.isFinite(l.amount)).map(l => [l.date,l.location,'Fuel',l.amount,l.fuelLitres ?? '',l.ratePerL ?? '',l.notes || '']),
      ...read().items.map(e => [e.date,e.merchant,e.category,e.amount,e.litres ?? '',e.rate ?? '',e.notes || ''])];
  }
  function exportCSV() {
    const rows = [['Date','Merchant','Category','Amount AUD','Litres','AUD per litre','Notes'], ...exportRows()];
    const csv = rows.map(r => r.map(v => {
      let s = String(v); if (typeof v === 'string' && /^[=+@\-\t\r]/.test(s)) s = "'"+s;
      return '"'+s.replace(/"/g,'""')+'"';
    }).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a'); a.href=url; a.download='trip-expenses.csv'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function printReport() {
    const win = window.open('','_blank');
    if (!win) { showToast('Allow pop-ups to print the report.',false); return; }
    win.document.write('<!doctype html><html><head><title>Trip expenses</title><style>body{font:14px system-ui;padding:20px}td,th{border:1px solid #ccc;padding:8px;text-align:left}table{border-collapse:collapse;width:100%}</style></head><body><h1>'+escape(getActiveTrip().name)+'</h1><p>Spent '+escape(el('spent').textContent)+' · Remaining '+escape(el('left').textContent)+'</p><table><tr>'+['Date','Merchant','Category','AUD','Litres','AUD/L','Notes'].map(x=>'<th>'+x+'</th>').join('')+'</tr>'+exportRows().map(r=>'<tr>'+r.map(x=>'<td>'+escape(x)+'</td>').join('')+'</tr>').join('')+'</table></body></html>');
    win.document.close(); win.focus(); win.print();
  }
  function init() {
    el('filter').onchange = render;
    el('manual').onclick = () => { el('status').textContent=''; open(); };
    el('camera').onclick = () => el('scan').click();
    el('scan').onchange = e => scan(e.target.files[0]);
    el('form').onsubmit = save; el('category').onchange = fuelFields;
    el('new-category').onclick = () => { el('custom').hidden = false; el('custom-name').focus(); };
    el('create-category').onclick = addCategory;
    el('cancel').onclick = close; el('delete').onclick = remove;
    el('xlsx').onclick = async () => {
      try {
        if (typeof XLSX === 'undefined') await new Promise((resolve,reject) => {
          const s = document.createElement('script'); s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
          s.onload=resolve; s.onerror=reject; document.head.appendChild(s);
        });
        const wb=XLSX.utils.book_new();
        const rows=[['Date','Merchant','Category','Amount AUD','Litres','AUD per litre','Notes'],...exportRows()];
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Trip expenses');
        XLSX.writeFile(wb,'trip-expenses.xlsx');
      } catch (_) { showToast('Spreadsheet unavailable. Try CSV or reconnect.',false); }
    };
    el('csv').onclick = exportCSV; el('pdf').onclick = printReport;
    render();
  }
  return {read,write,sum,fuelLogs,render,init,close};
})();
function startExpenseBook() { ExpenseBook.init(); }
if (window.fuelReady) startExpenseBook();
else document.addEventListener('fuel-ready', startExpenseBook, {once:true});
