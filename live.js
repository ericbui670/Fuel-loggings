/* Live trip sharing over WebRTC. The host owns the trip and accepts new entries. */
const LiveTrip = (() => {
  let peer = null, role = '', hostTrip = null, secret = '', guestTrip = null;
  let upstream = null, base = null, pending = null, timer = null, connected = false;
  const clients = new Set();
  const status = () => document.getElementById('live-status');
  const say = text => {
    if (status()) status().textContent = text;
    const banner = document.getElementById('live-banner');
    if (banner) {
      banner.hidden = !role;
      document.getElementById('live-banner-text').textContent = text;
    }
  };
  const clone = x => JSON.parse(JSON.stringify(x));
  const read = (key,fallback) => {
    try { return JSON.parse(appStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; }
  };
  const bookKey = id => 'fuellog_expenses_v1_' + id;
  const logKey = id => tripLogsKey(id);
  const budgetKey = id => 'fuellog_budget_' + id;
  const defaults = () => ({categories:['Fuel','Food & Drinks','Entertainment','Accommodation','Shopping'],items:[]});
  function snapshot(id) {
    const trip = loadTrips().find(t => t.id === id);
    if (!trip) return null;
    return {name:trip.name, logs:read(logKey(id),[]), book:read(bookKey(id),defaults()), budget:read(budgetKey(id),null)};
  }
  const validId = id => (typeof id === 'number' && Number.isSafeInteger(id)) ||
    (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(id));
  const cleanText = (v,n=120) => String(v ?? '').replace(/[<>&"'\\\u0000-\u001f]/g,' ').trim().slice(0,n);
  const positive = n => Number.isFinite(Number(n)) && Number(n) > 0 && Number(n) < 1000000;
  const dateOk = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
  function cleanExpense(e) {
    if (!e || !validId(e.id) || !dateOk(e.date) || !positive(e.amount) || !cleanText(e.merchant)) return null;
    const category = cleanText(e.category,45);
    if (!category) return null;
    return {id:e.id, date:e.date, merchant:cleanText(e.merchant), category,
      amount:Math.round(Number(e.amount)*100)/100, litres:category === 'Fuel' && positive(e.litres) ? Number(e.litres) : null,
      rate:category === 'Fuel' && positive(e.rate) ? Number(e.rate) : null, notes:cleanText(e.notes,500)};
  }
  function cleanLog(e) {
    const validLogDate = d => typeof d === 'string' && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(d);
    if (!e || !validId(e.id) || !validLogDate(e.date) || !cleanText(e.location) ||
        e.odometer == null || !Number.isFinite(Number(e.odometer)) || Number(e.odometer) < 0) return null;
    const fuel = e.fuelLitres != null;
    if (fuel && (!positive(e.fuelLitres) || !positive(e.ratePerL) || !positive(e.amount))) return null;
    return {id:e.id,date:e.date,time:cleanText(e.time,20),location:cleanText(e.location),odometer:Number(e.odometer),
      category:fuel ? (e.category === 'Fuel/Stop' ? 'Fuel/Stop' : 'Fuel') : 'Stop',
      fuelLitres:fuel ? Number(e.fuelLitres) : null,ratePerL:fuel ? Number(e.ratePerL) : null,
      amount:fuel ? Math.round(Number(e.fuelLitres)*Number(e.ratePerL)*100)/100 : null,
      fuelType:cleanText(e.fuelType,30),notes:cleanText(e.notes,500),vehicleId:null,vehicleName:cleanText(e.vehicleName,60),vehicleMode:'car'};
  }
  function additions(local, previous) {
    const oldLogs = new Set(previous.logs.map(x => String(x.id)));
    const oldItems = new Set(previous.book.items.map(x => String(x.id)));
    return {logs:local.logs.filter(x => !oldLogs.has(String(x.id))),
      items:local.book.items.filter(x => !oldItems.has(String(x.id)))};
  }
  function hasAdds(a) { return a.logs.length || a.items.length; }
  function send(c, data) { if (c && c.open) { try { c.send(data); } catch (_) {} } }
  function broadcast() {
    if (role !== 'host') return;
    const state = snapshot(hostTrip);
    if (!state) { stop(); return; }
    clients.forEach(c => send(c,{type:'state',state}));
  }
  function saveState(id,state) {
    appStorage.setItem(logKey(id),JSON.stringify(state.logs));
    appStorage.setItem(logKey(id)+'_backup',JSON.stringify(state.logs));
    appStorage.setItem(bookKey(id),JSON.stringify(state.book));
    appStorage.setItem(budgetKey(id),JSON.stringify(state.budget));
    if (getActiveTrip().id === id) {
      loadLogs(); currentSummary = null; renderAll(); loadBudgetSettings(); renderBudgetBar();
      if (document.getElementById('content-expenses').classList.contains('active')) ExpenseBook.render();
    }
  }
  function receiveState(state, ack) {
    if (!state || !Array.isArray(state.logs) || !state.book || !Array.isArray(state.book.items) ||
        !Array.isArray(state.book.categories)) return;
    let localAdds = {logs:[],items:[]};
    if (guestTrip && base) {
      localAdds = additions(snapshot(guestTrip) || base,base);
      if (ack && pending) {
        const sentL = new Set(pending.logs.map(x => String(x.id)));
        const sentE = new Set(pending.items.map(x => String(x.id)));
        localAdds.logs = localAdds.logs.filter(x => !sentL.has(String(x.id)));
        localAdds.items = localAdds.items.filter(x => !sentE.has(String(x.id)));
        pending = null;
      }
    }
    const firstJoin = !guestTrip || !loadTrips().some(t => t.id === guestTrip);
    if (firstJoin) {
      guestTrip = Date.now();
      while (loadTrips().some(t => t.id === guestTrip)) guestTrip++;
      const trips = loadTrips();
      trips.push({id:guestTrip,name:cleanText(state.name,80)+' (shared)',created:new Date().toISOString()});
      appStorage.setItem(TRIPS_KEY,JSON.stringify(trips));
      appStorage.setItem(ACTIVE_TRIP_KEY,guestTrip);
    }
    base = clone(state);
    const merged = clone(state);
    const lIds = new Set(merged.logs.map(x => String(x.id)));
    const eIds = new Set(merged.book.items.map(x => String(x.id)));
    localAdds.logs.forEach(x => { if (!lIds.has(String(x.id))) merged.logs.push(x); });
    localAdds.items.forEach(x => { if (!eIds.has(String(x.id))) merged.book.items.push(x); });
    merged.book.items.forEach(x => { if (!merged.book.categories.includes(x.category)) merged.book.categories.push(x.category); });
    applying = true;
    try { saveState(guestTrip,merged); } finally { applying = false; }
    document.body.classList.add('live-guest');
    if (firstJoin && getActiveTrip().id === guestTrip) {
      switchTab('home');
      document.getElementById('live-dialog').close();
    }
    say('Connected to shared trip. New entries sync while the host is online.');
    if (!pending && hasAdds(localAdds)) schedule();
  }
  function propose() {
    if (role !== 'guest' || !connected || !base || pending || !guestTrip) return;
    const local = snapshot(guestTrip);
    if (!local) return;
    const adds = additions(local,base);
    if (!hasAdds(adds)) return;
    pending = clone(adds);
    send(upstream,{type:'add',...adds});
    say('Sending new entries to the host…');
  }
  function accept(c, data) {
    if (!data || data.type !== 'add' || !Array.isArray(data.logs) || !Array.isArray(data.items) ||
        data.logs.length + data.items.length > 100) return;
    const state = snapshot(hostTrip);
    if (!state) return;
    const lIds = new Set(state.logs.map(x => String(x.id)));
    const eIds = new Set(state.book.items.map(x => String(x.id)));
    let changed = false;
    data.logs.map(cleanLog).filter(Boolean).forEach(x => {
      if (!lIds.has(String(x.id))) { state.logs.push(x); lIds.add(String(x.id)); changed = true; }
    });
    data.items.map(cleanExpense).filter(Boolean).forEach(x => {
      if (!eIds.has(String(x.id))) {
        state.book.items.push(x); eIds.add(String(x.id)); changed = true;
        if (!state.book.categories.includes(x.category)) state.book.categories.push(x.category);
      }
    });
    if (changed) {
      applying = true;
      try { saveState(hostTrip,state); } finally { applying = false; }
    }
    send(c,{type:'ack',state});
    if (changed) broadcast();
  }
  let applying = false;
  function schedule() {
    if (applying || !role) return;
    clearTimeout(timer);
    timer = setTimeout(() => role === 'host' ? broadcast() : propose(),300);
  }
  function watchStorage() {
    const original = appStorage.setItem.bind(appStorage);
    appStorage.setItem = (key,value) => {
      original(key,value);
      const id = role === 'host' ? hostTrip : guestTrip;
      if (id && (key === logKey(id) || key === bookKey(id) || key === budgetKey(id) || key === TRIPS_KEY)) schedule();
    };
  }
  function loadPeer() {
    if (window.Peer) return Promise.resolve(window.Peer);
    return new Promise((resolve,reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
      s.onload = () => window.Peer ? resolve(window.Peer) : reject(new Error('Sharing library unavailable.'));
      s.onerror = () => reject(new Error('Connect to the internet to use live sharing.'));
      document.head.appendChild(s);
    });
  }
  function newSecret() {
    const bytes = new Uint8Array(24); crypto.getRandomValues(bytes);
    return Array.from(bytes,b => b.toString(16).padStart(2,'0')).join('');
  }
  function stop() {
    clearTimeout(timer);
    clients.forEach(c => c.close()); clients.clear();
    if (upstream) upstream.close();
    if (peer) peer.destroy();
    peer = null; upstream = null; connected = false; role = ''; pending = null; base = null;
    hostTrip = null; guestTrip = null; secret = '';
    document.body.classList.remove('live-guest');
    const link = document.getElementById('live-link'); if (link) link.value = '';
    say('Sharing stopped. Your local trip is still saved.');
  }
  function dialog() {
    const d = document.getElementById('live-dialog');
    if (d && !d.open) d.showModal();
  }
  async function host() {
    dialog();
    if (role === 'host') { say('Live sharing is active for this trip.'); return; }
    if (role) { say('Leave the current live session first.'); return; }
    say('Connecting to the sharing service…');
    try {
      const Peer = await loadPeer();
      role = 'host'; hostTrip = getActiveTrip().id; secret = newSecret();
      peer = new Peer();
      peer.on('open', id => {
        const url = new URL(location.href); url.hash = new URLSearchParams({live:id,key:secret}).toString();
        document.getElementById('live-link').value = url.toString();
        say('Link ready. Anyone with it can view and add entries while you are online.');
      });
      peer.on('connection', c => {
        let allowed = false;
        const timeout = setTimeout(() => { if (!allowed) c.close(); },10000);
        c.on('data', data => {
          if (!allowed) {
            if (data?.type !== 'hello' || data.key !== secret || clients.size >= 8) { c.close(); return; }
            allowed = true; clearTimeout(timeout); clients.add(c);
            send(c,{type:'state',state:snapshot(hostTrip)});
            say('Connected guests: '+clients.size);
          } else accept(c,data);
        });
        c.on('close', () => { clearTimeout(timeout); clients.delete(c); say('Connected guests: '+clients.size); });
        c.on('error', () => c.close());
      });
      peer.on('error', err => { say('Sharing connection failed. Check internet and try again.'); stop(); });
      peer.on('disconnected', () => say('Signaling disconnected. Existing connections may continue. Restart sharing to invite new guests.'));
    } catch (e) { stop(); say(e.message); }
  }
  async function join() {
    const p = new URLSearchParams(location.hash.slice(1));
    const id = p.get('live'), token = p.get('key');
    if (!id || !token || role) return;
    say('Connecting to the trip…');
    try {
      const Peer = await loadPeer();
      role = 'guest'; peer = new Peer();
      peer.on('open', () => {
        upstream = peer.connect(id,{reliable:true});
        upstream.on('open', () => { connected = true; send(upstream,{type:'hello',key:token}); });
        upstream.on('data', d => {
          if (d?.type === 'state' || d?.type === 'ack') receiveState(d.state,d.type === 'ack');
        });
        upstream.on('close', () => { connected = false; say('Disconnected. Local entries are saved, but will not sync. Rejoin from the link.'); });
        upstream.on('error', () => { connected = false; say('Connection failed. Reopen the invite to reconnect.'); });
      });
      peer.on('error', () => { stop(); say('Could not join. Ask the host to start sharing again.'); });
    } catch (e) { stop(); say(e.message); }
  }
  async function copy() {
    const input = document.getElementById('live-link');
    if (!input.value) { say('Start sharing first.'); return; }
    try { await navigator.clipboard.writeText(input.value); say('Invite link copied.'); }
    catch (_) { input.focus(); input.select(); say('Select and copy the invite link.'); }
  }
  async function share() {
    const link = document.getElementById('live-link').value;
    if (!link) { say('Start sharing first.'); return; }
    if (!navigator.share) { await copy(); return; }
    try { await navigator.share({title:'Fuel Log trip',text:'Join my live trip',url:link}); }
    catch (e) { if (e.name !== 'AbortError') await copy(); }
  }
  function init() {
    watchStorage();
    document.getElementById('live-open').onclick = () => {
      dialog();
      if (!role) say('Start a live session for the current trip.');
    };
    document.getElementById('live-start').onclick = host;
    document.getElementById('live-copy').onclick = copy;
    document.getElementById('live-share').onclick = share;
    document.getElementById('live-stop').onclick = stop;
    document.getElementById('live-close').onclick = () => document.getElementById('live-dialog').close();
    document.getElementById('live-join').onclick = join;
    if (new URLSearchParams(location.hash.slice(1)).has('live')) {
      dialog(); document.getElementById('live-join').hidden = false;
      say('Join this trip to view it and add expenses or fuel logs.');
    }
  }
  return {init};
})();
if (window.fuelReady) LiveTrip.init();
else document.addEventListener('fuel-ready',LiveTrip.init,{once:true});
