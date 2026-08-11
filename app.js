// LMN PPMS — Lastmile Networks Planned Preventive Maintenance System
// Supports DEMO mode (localStorage) and LIVE mode (Supabase)

const TODAY = new Date('2026-08-10');
let currentView = 'dashboard';
let currentDept = null;
let searchQuery = '';
let deferredPrompt = null;
let sentReminders = JSON.parse(localStorage.getItem('enkipai_reminders') || '[]');
let currentRole = localStorage.getItem('enkipai_role') || null;
let currentUser = null;
let supabaseClient = null;
let currentProperty = null;
let internetMonitorTimer = null;
let internetMonitorState = { ip: '', status: 'unknown', lastCheck: null, latencyMs: null, history: [] };

const PROPERTIES = {
  ENKIPAI: { code: 'ENKIPAI', name: 'Enkipai Hill Hotel', location: 'Narok, Kenya', publicIp: '' },
  SAFARI:  { code: 'SAFARI',  name: 'Safari Lodge Resort', location: 'Maasai Mara', publicIp: '' },
  COAST:   { code: 'COAST',   name: 'Coastal Bay Resort', location: 'Mombasa', publicIp: '' }
};

(function initBackend() {
  const cfg = window.LMN_CONFIG || {};
  if (!cfg.DEMO_MODE && window.supabase && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
    supabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    console.info('[LMN PPMS] Live mode — Supabase connected');
  } else {
    console.info('[LMN PPMS] Demo mode — localStorage. Add SUPABASE_URL + ANON_KEY in config.js for live accounts.');
  }
})();

const ROLE_PERMS = {
  staff: {
    label: 'Staff / Operations', short: 'Staff', avatar: 'S',
    color: 'from-brand-500 to-brand-700',
    views: ['dashboard','equipment','calendar','reports','finance','reminders','integrations','utilities','tickets','invoices','rates','vendors','users','backoffice'],
    fullData: true,
    accountType: 'individual'
  },
  technician: {
    label: 'Technician (Individual)', short: 'Technician', avatar: 'T',
    color: 'from-brand-400 to-brand-600',
    views: ['dashboard','equipment','calendar','tickets','invoices','rates'],
    fullData: false,
    accountType: 'individual',
    depts: ['ops','kitchen','housekeeping','pool','garden']
  },
  contractor: {
    label: 'Contractor (Company)', short: 'Contractor', avatar: 'C',
    color: 'from-amber-500 to-amber-700',
    views: ['dashboard','equipment','calendar','tickets','invoices','rates'],
    fullData: false,
    accountType: 'company',
    depts: ['ops','kitchen','rooms'],
    keywords: ['generator','fire','ac ','air conditioning','oven','fryer','boiler','pump','ro ','hose']
  }
};

function loadOpsData() {
  try { return JSON.parse(localStorage.getItem('lmn_ops_v1') || '{}'); } catch (e) { return {}; }
}
function saveOpsData(patch) {
  const cur = loadOpsData();
  Object.assign(cur, patch);
  localStorage.setItem('lmn_ops_v1', JSON.stringify(cur));
}
function getVendors() {
  const d = loadOpsData();
  if (d.vendors) return d.vendors;
  const seed = [
    { id: 'v1', name: 'Elite Tools Ltd', contact: 'James Otieno', email: 'james@elitetools.co.ke', phone: '+254712000111', specialties: 'Kitchen plant, laundry', active: true },
    { id: 'v2', name: 'Narok Fire Services', contact: 'Mary Wanjiku', email: 'ops@narokfire.co.ke', phone: '+254722000222', specialties: 'Fire systems, hydrants', active: true },
    { id: 'v3', name: 'Rift Power Solutions', contact: 'Peter Kamau', email: 'peter@riftpower.co.ke', phone: '+254733000333', specialties: 'Generators, electrical', active: true }
  ];
  saveOpsData({ vendors: seed });
  return seed;
}
function getTickets() { return loadOpsData().tickets || []; }
function getInvoices() { return loadOpsData().invoices || []; }
function getRateOffers() { return loadOpsData().rates || []; }
function getUsers() {
  const d = loadOpsData();
  if (d.users) return d.users;
  const seed = [
    { id: 'u1', name: 'Operations Manager', email: 'ops@lastmilenetworks.co.ke', role: 'staff', accountType: 'individual', privileges: { manage_users: true, manage_vendors: true, approve_invoices: true, delete_vendors: true }, active: true },
    { id: 'u2', name: 'John Mwangi', email: 'john.tech@example.com', role: 'technician', accountType: 'individual', privileges: {}, active: true },
    { id: 'u3', name: 'Elite Tools Ltd', email: 'james@elitetools.co.ke', role: 'contractor', accountType: 'company', companyName: 'Elite Tools Ltd', privileges: {}, active: true }
  ];
  saveOpsData({ users: seed });
  return seed;
}

// Utilities & recurring OPEX (KES)
const UTILITIES = [
  { id: 'u01', category: 'Electricity', name: 'Kenya Power (main supply)', unit: 'kWh', cycle: 'Monthly', lastReading: 18420, prevReading: 16210, rate: 28.5, lastCost: 62985, lastDate: '2026-07-28', nextDue: '2026-08-28', notes: 'Peak season rise' },
  { id: 'u02', category: 'Electricity', name: 'Backup Generator diesel top-up', unit: 'Litres', cycle: 'As needed', lastReading: 420, prevReading: 0, rate: 185, lastCost: 77700, lastDate: '2026-08-05', nextDue: '2026-08-20', notes: 'After load test' },
  { id: 'u03', category: 'Water', name: 'County water supply', unit: 'm³', cycle: 'Monthly', lastReading: 312, prevReading: 278, rate: 95, lastCost: 32300, lastDate: '2026-07-25', nextDue: '2026-08-25', notes: 'Includes pool top-up' },
  { id: 'u04', category: 'Water', name: 'Borehole / RO plant electricity share', unit: 'kWh', cycle: 'Monthly', lastReading: 890, prevReading: 810, rate: 28.5, lastCost: 25365, lastDate: '2026-07-28', nextDue: '2026-08-28', notes: 'Allocated from main meter' },
  { id: 'u05', category: 'Gas', name: 'LPG (kitchen + laundry)', unit: 'kg', cycle: 'Bi-weekly', lastReading: 180, prevReading: 0, rate: 210, lastCost: 37800, lastDate: '2026-08-01', nextDue: '2026-08-15', notes: 'Two cylinders delivered' },
  { id: 'u06', category: 'Diesel', name: 'Generator diesel stock', unit: 'Litres', cycle: 'Monthly', lastReading: 850, prevReading: 430, rate: 185, lastCost: 77700, lastDate: '2026-08-05', nextDue: '2026-09-05', notes: 'Bulk purchase' },
  { id: 'u07', category: 'Renewable', name: 'Solar water heating (savings credit)', unit: 'kWh equiv.', cycle: 'Monthly', lastReading: 1240, prevReading: 1180, rate: -18, lastCost: -22320, lastDate: '2026-07-31', nextDue: '2026-08-31', notes: 'Avoided grid cost' },
  { id: 'u08', category: 'Motor Vehicles', name: 'Staff shuttle – fuel', unit: 'Litres', cycle: 'Weekly', lastReading: 95, prevReading: 0, rate: 185, lastCost: 17575, lastDate: '2026-08-08', nextDue: '2026-08-15', notes: 'Toyota Hiace' },
  { id: 'u09', category: 'Motor Vehicles', name: 'Management vehicle – fuel + service', unit: 'Litres + service', cycle: 'Monthly', lastReading: 140, prevReading: 0, rate: 185, lastCost: 38900, lastDate: '2026-08-03', nextDue: '2026-09-03', notes: 'Includes oil change' },
  { id: 'u10', category: 'Motor Vehicles', name: 'Golf cart / buggy battery & maint.', unit: 'Service', cycle: 'Quarterly', lastReading: 1, prevReading: 0, rate: 12500, lastCost: 12500, lastDate: '2026-05-12', nextDue: '2026-08-12', notes: 'Due this month' },
  { id: 'u11', category: 'Other', name: 'Internet / fibre (operations)', unit: 'Fixed', cycle: 'Monthly', lastReading: 1, prevReading: 0, rate: 18500, lastCost: 18500, lastDate: '2026-08-01', nextDue: '2026-09-01', notes: 'Business package' },
  { id: 'u12', category: 'Other', name: 'Waste disposal & septic', unit: 'Trip', cycle: 'Monthly', lastReading: 4, prevReading: 0, rate: 4500, lastCost: 18000, lastDate: '2026-07-30', nextDue: '2026-08-30', notes: '4 collections' }
];

// Financial estimates (KES) — realistic Kenyan hospitality service costs
function estimateServiceCost(item) {
  if (item.cost) return item.cost;
  const name = (item.name || '').toLowerCase();
  const cycle = (item.cycle || '').toLowerCase();
  let base = 3500;
  if (name.includes('generator') || name.includes('110 kva')) base = 45000;
  else if (name.includes('washing') || name.includes('dryer') || name.includes('boiler')) base = 18000;
  else if (name.includes('ac ') || name.includes('air conditioning') || name.includes('heat pump')) base = 12000;
  else if (name.includes('fridge') || name.includes('freezer') || name.includes('chiller') || name.includes('ice')) base = 6500;
  else if (name.includes('oven') || name.includes('fryer') || name.includes('grill') || name.includes('range')) base = 8000;
  else if (name.includes('pump') || name.includes('ro ') || name.includes('water treatment')) base = 9500;
  else if (name.includes('cctv') || name.includes('nvr') || name.includes('alarm')) base = 4500;
  else if (name.includes('lock') || name.includes('door')) base = 2500;
  else if (name.includes('tv') || name.includes('projector') || name.includes('sound')) base = 3000;
  else if (name.includes('treadmill') || name.includes('elliptical') || name.includes('bike') || name.includes('gym')) base = 7000;
  else if (name.includes('mower') || name.includes('irrigation') || name.includes('scaffold')) base = 4000;
  else if (name.includes('fire extinguisher') || name.includes('hose')) base = 1500;
  else if (name.includes('phone') || name.includes('computer') || name.includes('printer') || name.includes('wifi') || name.includes('router')) base = 2000;

  // Quantity multiplier (capped)
  const qty = typeof item.qty === 'number' ? Math.min(item.qty, 8) : 1;
  return Math.round(base * (0.7 + qty * 0.15));
}

function formatKES(n) {
  return 'KES ' + Number(n).toLocaleString('en-KE');
}

// Load persisted overrides
function loadData() {
  const saved = localStorage.getItem('enkipai_ppm_v1');
  if (saved) {
    try {
      const overrides = JSON.parse(saved);
      EQUIPMENT.forEach(item => {
        if (overrides[item.id]) Object.assign(item, overrides[item.id]);
      });
    } catch (e) {}
  }
}

function saveData() {
  const overrides = {};
  EQUIPMENT.forEach(item => {
    overrides[item.id] = { last: item.last, next: item.next, remarks: item.remarks };
  });
  localStorage.setItem('enkipai_ppm_v1', JSON.stringify(overrides));
}

function parseDate(str) {
  if (!str || str === 'New' || str === 'Never' || str === 'TBD') return null;
  const d = new Date(str);
  return isNaN(d) ? null : d;
}

function daysUntil(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return null;
  return Math.ceil((d - TODAY) / (1000 * 60 * 60 * 24));
}

function getStatus(item) {
  const days = daysUntil(item.next);
  if (days === null) return { key: 'unknown', label: 'Unknown', cls: 'bg-slate-500/20 text-slate-400 border-slate-500/40' };
  if (days < 0) return { key: 'overdue', label: `Overdue ${Math.abs(days)}d`, cls: 'status-overdue' };
  if (days <= 7) return { key: 'critical', label: `Due in ${days}d`, cls: 'status-critical' };
  if (days <= 30) return { key: 'due', label: `Due in ${days}d`, cls: 'status-due' };
  return { key: 'ok', label: 'On track', cls: 'status-ok' };
}

function formatDate(str) {
  if (!str || str === 'New' || str === 'Never' || str === 'TBD') return str || '—';
  const d = parseDate(str);
  if (!d) return str;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getVisibleEquipment() {
  const role = ROLE_PERMS[currentRole];
  if (!role || role.fullData) return EQUIPMENT;
  return EQUIPMENT.filter(i => {
    if (role.depts && role.depts.includes(i.dept)) {
      if (role.keywords) {
        const n = (i.name || '').toLowerCase();
        return role.keywords.some(k => n.includes(k));
      }
      return true;
    }
    return false;
  });
}

function showAuthTab(tab) {
  const loginForm = document.getElementById('loginForm');
  const signupForm = document.getElementById('signupForm');
  const tabLogin = document.getElementById('tabLogin');
  const tabSignup = document.getElementById('tabSignup');
  if (tab === 'login') {
    loginForm.classList.remove('hidden');
    signupForm.classList.add('hidden');
    tabLogin.className = 'flex-1 py-3 text-sm font-medium text-brand-400 border-b-2 border-brand-500 bg-navy-900/50';
    tabSignup.className = 'flex-1 py-3 text-sm font-medium text-navy-400 hover:text-navy-200 border-b-2 border-transparent';
  } else {
    signupForm.classList.remove('hidden');
    loginForm.classList.add('hidden');
    tabSignup.className = 'flex-1 py-3 text-sm font-medium text-brand-400 border-b-2 border-brand-500 bg-navy-900/50';
    tabLogin.className = 'flex-1 py-3 text-sm font-medium text-navy-400 hover:text-navy-200 border-b-2 border-transparent';
  }
}

function verifyProperty() {
  const raw = (document.getElementById('propertyCode')?.value || '').trim().toUpperCase();
  const hint = document.getElementById('propertyHint');
  const nameEl = document.getElementById('propertyName');
  if (!raw) {
    if (hint) { hint.textContent = 'Property code is required.'; hint.className = 'text-2xs text-red-400 mt-1.5'; }
    nameEl?.classList.add('hidden');
    currentProperty = null;
    return false;
  }
  const prop = PROPERTIES[raw];
  if (!prop) {
    if (hint) { hint.textContent = 'Unknown property code. Demo codes: ENKIPAI, SAFARI, COAST'; hint.className = 'text-2xs text-red-400 mt-1.5'; }
    nameEl?.classList.add('hidden');
    currentProperty = null;
    return false;
  }
  currentProperty = prop;
  localStorage.setItem('lmn_property', prop.code);
  if (hint) { hint.textContent = prop.location; hint.className = 'text-2xs text-navy-500 mt-1.5'; }
  if (nameEl) {
    nameEl.textContent = '✓ ' + prop.name;
    nameEl.classList.remove('hidden');
  }
  return true;
}

function showRolePicker() {
  const authCard = document.getElementById('authCard');
  if (authCard) authCard.classList.add('hidden');
  const picker = document.getElementById('rolePicker');
  if (picker) picker.classList.remove('hidden');
}

async function doLogin() {
  if (!verifyProperty()) {
    alert('Enter a valid property code first.\n\nDemo codes:\n• ENKIPAI — Enkipai Hill Hotel\n• SAFARI — Safari Lodge Resort\n• COAST — Coastal Bay Resort');
    return;
  }
  const email = document.getElementById('loginEmail')?.value?.trim();
  const password = document.getElementById('loginPass')?.value;

  // Try live Supabase auth when configured
  if (supabaseClient && email && password) {
    try {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentUser = data.user;
      let role = 'technician';
      try {
        const { data: profile } = await supabaseClient.from('profiles').select('role, full_name').eq('id', data.user.id).single();
        if (profile?.role) role = profile.role;
      } catch (e) { /* profile optional */ }
      loginAs(role);
      return;
    } catch (err) {
      // Fall through to demo role picker so the app remains usable
      console.warn('[LMN PPMS] Supabase sign-in failed, using demo role picker:', err.message || err);
      showRolePicker();
      return;
    }
  }

  // Demo mode — show role picker
  showRolePicker();
}

async function doSignup() {
  const email = document.querySelector('#signupForm input[type="email"]')?.value?.trim();
  const password = document.querySelector('#signupForm input[type="password"]')?.value;
  const first = document.querySelector('#signupForm input[placeholder="Jane"]')?.value?.trim() || '';
  const last = document.querySelector('#signupForm input[placeholder="Doe"]')?.value?.trim() || '';
  const roleSelect = document.querySelector('#signupForm select');
  const role = roleSelect?.value || 'technician';
  const fullName = (first + ' ' + last).trim() || email?.split('@')[0];

  if (supabaseClient) {
    try {
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName, role } }
      });
      if (error) throw error;
      alert('Account created. Check your email to confirm (if required), then sign in.');
      showAuthTab('login');
      return;
    } catch (err) {
      alert('Sign-up failed: ' + (err.message || err));
      return;
    }
  }

  alert('Account created (demo). Sign in and select your workspace role.\n\nTo enable real accounts, add Supabase keys to config.js and run schema.sql.');
  showAuthTab('login');
}

async function oauthLogin(provider) {
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.signInWithOAuth({
      provider: provider === 'microsoft' ? 'azure' : 'google',
      options: { redirectTo: window.location.origin }
    });
    if (error) alert('OAuth error: ' + error.message);
    return;
  }
  alert(`${provider === 'google' ? 'Google' : 'Microsoft'} sign-in is available once Supabase OAuth is configured.\n\nContinuing with demo role selection.`);
  showRolePicker();
}

function loginAs(role) {
  if (!currentProperty) {
    const saved = localStorage.getItem('lmn_property');
    if (saved && PROPERTIES[saved]) currentProperty = PROPERTIES[saved];
    else if (!verifyProperty()) {
      alert('Select a property code on the login screen first.');
      return;
    }
  }
  currentRole = role;
  localStorage.setItem('enkipai_role', role);
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('authCard')?.classList.remove('hidden');
  document.getElementById('rolePicker')?.classList.add('hidden');
  applyRoleUI();
  setView(ROLE_PERMS[role].views.includes('dashboard') ? 'dashboard' : ROLE_PERMS[role].views[0]);
}

async function logout() {
  if (supabaseClient) {
    try { await supabaseClient.auth.signOut(); } catch (e) {}
  }
  currentRole = null;
  currentUser = null;
  localStorage.removeItem('enkipai_role');
  document.getElementById('loginScreen')?.classList.remove('hidden');
  document.getElementById('authCard')?.classList.remove('hidden');
  document.getElementById('rolePicker')?.classList.add('hidden');
  showAuthTab('login');
}

function applyRoleUI() {
  const role = ROLE_PERMS[currentRole];
  if (!role) return;
  document.getElementById('roleLabel').textContent = role.short;
  const propLabel = document.getElementById('propertyLabel');
  if (propLabel) {
    if (!currentProperty) {
      const saved = localStorage.getItem('lmn_property');
      if (saved && PROPERTIES[saved]) currentProperty = PROPERTIES[saved];
    }
    propLabel.textContent = currentProperty ? currentProperty.name : 'No property';
  }
  const av = document.getElementById('roleAvatar');
  av.textContent = role.avatar;
  av.className = `w-9 h-9 rounded-full bg-gradient-to-br ${role.color} flex items-center justify-center text-sm font-bold text-white shadow-lg`;

  document.querySelectorAll('.staff-only').forEach(el => {
    el.style.display = role.fullData ? '' : 'none';
  });
  document.querySelectorAll('.nav-btn').forEach(btn => {
    const v = btn.dataset.view;
    if (v && !role.views.includes(v)) btn.style.display = 'none';
    else if (v) btn.style.display = '';
  });
}

// ========== RENDERERS ==========

function renderDashboard() {
  const items = getVisibleEquipment();
  const total = items.length;
  const statuses = items.map(getStatus);
  const overdue = statuses.filter(s => s.key === 'overdue').length;
  const critical = statuses.filter(s => s.key === 'critical').length;
  const dueSoon = statuses.filter(s => s.key === 'due').length;
  const ok = statuses.filter(s => s.key === 'ok').length;

  const byDept = DEPARTMENTS.map(d => {
    const deptItems = items.filter(e => e.dept === d.id);
    const od = deptItems.filter(i => getStatus(i).key === 'overdue').length;
    return { ...d, count: deptItems.length, overdue: od };
  }).filter(d => d.count > 0);

  const upcoming = items
    .map(i => ({ ...i, days: daysUntil(i.next), status: getStatus(i) }))
    .filter(i => i.days !== null && i.days <= 14)
    .sort((a, b) => a.days - b.days)
    .slice(0, 8);

  const criticalItems = items.filter(i => {
    const s = getStatus(i).key;
    return s === 'overdue' || s === 'critical';
  }).slice(0, 6);

  const roleBanner = currentRole !== 'staff' ? `
    <div class="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 text-sm text-amber-200 flex items-center gap-3">
      <span class="text-lg">🔒</span>
      <span>You are logged in as <strong>${ROLE_PERMS[currentRole].label}</strong>. Showing only assets in your scope (${total} items). Staff have the full pervasive view.</span>
    </div>` : '';

  return `
    ${roleBanner}
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 fade-in">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 card-hover">
        <p class="text-xs text-slate-500 font-medium">Visible Assets</p>
        <p class="text-3xl font-bold mt-1">${total}</p>
        <p class="text-xs text-slate-500 mt-2">${currentRole === 'staff' ? 'All departments' : 'Your assigned scope'}</p>
      </div>
      <div class="bg-slate-900/80 border border-red-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-red-400/80 font-medium">Overdue</p>
        <p class="text-3xl font-bold mt-1 text-red-400">${overdue}</p>
        <p class="text-xs text-slate-500 mt-2">Immediate attention</p>
      </div>
      <div class="bg-slate-900/80 border border-amber-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-amber-400/80 font-medium">Due ≤ 7 days</p>
        <p class="text-3xl font-bold mt-1 text-amber-400">${critical}</p>
        <p class="text-xs text-slate-500 mt-2">This week</p>
      </div>
      <div class="bg-slate-900/80 border border-emerald-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-emerald-400/80 font-medium">On Track</p>
        <p class="text-3xl font-bold mt-1 text-emerald-400">${ok}</p>
        <p class="text-xs text-slate-500 mt-2">${Math.round(ok/total*100)}% compliance</p>
      </div>
    </div>

    <div class="grid lg:grid-cols-3 gap-6">
      <div class="lg:col-span-2 bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Department Health</h3>
        <div class="space-y-3">
          ${byDept.map(d => `
            <div class="flex items-center gap-3 cursor-pointer hover:bg-slate-800/50 rounded-xl p-2 -mx-2 transition" onclick="filterDept('${d.id}')">
              <span class="text-lg w-8 text-center">${d.icon}</span>
              <div class="flex-1 min-w-0">
                <div class="flex justify-between text-sm">
                  <span class="font-medium truncate">${d.name}</span>
                  <span class="text-slate-500">${d.count} assets</span>
                </div>
                <div class="mt-1.5 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div class="h-full rounded-full ${d.overdue > 0 ? 'bg-red-500' : 'bg-emerald-500'}" style="width: ${Math.max(8, 100 - (d.overdue / Math.max(d.count,1) * 100))}%"></div>
                </div>
              </div>
              ${d.overdue > 0 ? `<span class="text-xs font-medium text-red-400 bg-red-500/15 px-2 py-0.5 rounded-full">${d.overdue} overdue</span>` : `<span class="text-xs text-emerald-400">✓</span>`}
            </div>
          `).join('')}
        </div>
      </div>

      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Priority Alerts</h3>
        <div class="space-y-3 max-h-[420px] overflow-y-auto">
          ${criticalItems.length === 0 ? '<p class="text-sm text-slate-500">No critical items 🎉</p>' : criticalItems.map(i => {
            const s = getStatus(i);
            return `
              <div class="p-3 rounded-xl bg-slate-800/50 border border-slate-700/50 cursor-pointer hover:border-brand-500/40 transition" onclick="openEdit('${i.id}')">
                <div class="flex justify-between items-start gap-2">
                  <p class="text-sm font-medium leading-tight">${i.name}</p>
                  <span class="text-[10px] font-medium px-1.5 py-0.5 rounded-md shrink-0 ${s.cls}">${s.label}</span>
                </div>
                <p class="text-xs text-slate-500 mt-1">${DEPARTMENTS.find(d => d.id === i.dept)?.name}</p>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
      <div class="flex items-center justify-between mb-4">
        <h3 class="font-semibold">Upcoming Services (14 days)</h3>
        <button onclick="setView('calendar')" class="text-xs text-brand-400 hover:text-brand-300">View calendar →</button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-slate-500 border-b border-slate-800">
              <th class="pb-3 font-medium">Equipment</th>
              <th class="pb-3 font-medium">Department</th>
              <th class="pb-3 font-medium">Next Service</th>
              <th class="pb-3 font-medium">Status</th>
              <th class="pb-3 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            ${upcoming.map(i => `
              <tr class="border-b border-slate-800/50 hover:bg-slate-800/30">
                <td class="py-3 font-medium">${i.name}</td>
                <td class="py-3 text-slate-400">${DEPARTMENTS.find(d => d.id === i.dept)?.name}</td>
                <td class="py-3">${formatDate(i.next)}</td>
                <td class="py-3"><span class="text-[10px] font-medium px-2 py-0.5 rounded-md ${i.status.cls}">${i.status.label}</span></td>
                <td class="py-3 text-right"><button onclick="openEdit('${i.id}')" class="text-brand-400 hover:text-brand-300 text-xs">Update</button></td>
              </tr>
            `).join('') || '<tr><td colspan="5" class="py-8 text-center text-slate-500">No services due in the next 14 days</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

const ASSET_COLS = [
  { id: 'name', label: 'Equipment', default: true },
  { id: 'qty', label: 'Qty', default: true },
  { id: 'power', label: 'Power', default: false },
  { id: 'cycle', label: 'Cycle', default: true },
  { id: 'last', label: 'Last service', default: true },
  { id: 'next', label: 'Next service', default: true },
  { id: 'status', label: 'Status', default: true },
  { id: 'cost', label: 'Est. cost', default: false },
  { id: 'remarks', label: 'Remarks', default: true },
  { id: 'vendor', label: 'Vendor', default: false }
];

function getVisibleCols() {
  try {
    const saved = JSON.parse(localStorage.getItem('lmn_asset_cols') || 'null');
    if (Array.isArray(saved) && saved.length) return saved;
  } catch (e) {}
  return ASSET_COLS.filter(c => c.default).map(c => c.id);
}

function setVisibleCols(ids) {
  localStorage.setItem('lmn_asset_cols', JSON.stringify(ids));
}

function toggleAssetCol(id) {
  let cols = getVisibleCols();
  if (cols.includes(id)) {
    if (cols.length <= 2) return;
    cols = cols.filter(c => c !== id);
  } else {
    cols.push(id);
  }
  setVisibleCols(cols);
  refresh();
}

function renderEquipment(filterDept = null) {
  let items = getVisibleEquipment();
  if (filterDept) items = items.filter(i => i.dept === filterDept);
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    items = items.filter(i => i.name.toLowerCase().includes(q) || (i.remarks || '').toLowerCase().includes(q));
  }

  const statusFilter = document.getElementById('statusFilter')?.value || 'all';
  if (statusFilter !== 'all') {
    items = items.filter(i => getStatus(i).key === statusFilter);
  }

  const cols = getVisibleCols();
  const show = (id) => cols.includes(id);

  return `
    <div class="flex flex-wrap items-center gap-2 mb-3">
      <select id="statusFilter" onchange="refresh()" class="bg-navy-900 border border-navy-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-brand-600/40">
        <option value="all">All statuses</option>
        <option value="overdue">Overdue</option>
        <option value="critical">Due ≤ 7 days</option>
        <option value="due">Due ≤ 30 days</option>
        <option value="ok">On track</option>
      </select>
      <div class="relative">
        <button onclick="document.getElementById('colPicker').classList.toggle('hidden')" class="px-2.5 py-1.5 bg-navy-900 border border-navy-700 rounded-lg text-xs text-navy-300 hover:text-white">Columns ▾</button>
        <div id="colPicker" class="hidden absolute z-20 mt-1 left-0 bg-navy-900 border border-navy-700 rounded-lg p-2 shadow-xl min-w-[160px]">
          ${ASSET_COLS.map(c => `
            <label class="flex items-center gap-2 px-2 py-1 text-xs text-navy-300 hover:bg-navy-800 rounded cursor-pointer">
              <input type="checkbox" ${show(c.id) ? 'checked' : ''} onchange="toggleAssetCol('${c.id}')" class="rounded border-navy-600 text-brand-600" />
              ${c.label}
            </label>
          `).join('')}
        </div>
      </div>
      <span class="text-xs text-navy-500 ml-1">${items.length} items</span>
    </div>
    <div class="bg-navy-900/70 border border-navy-800 rounded-xl overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-navy-950/80 sticky top-0">
            <tr class="text-left text-2xs text-navy-500 border-b border-navy-800 uppercase tracking-wide">
              ${show('name') ? '<th class="px-3 py-2 font-medium">Equipment</th>' : ''}
              ${show('qty') ? '<th class="px-3 py-2 font-medium">Qty</th>' : ''}
              ${show('power') ? '<th class="px-3 py-2 font-medium">Power</th>' : ''}
              ${show('cycle') ? '<th class="px-3 py-2 font-medium">Cycle</th>' : ''}
              ${show('last') ? '<th class="px-3 py-2 font-medium">Last</th>' : ''}
              ${show('next') ? '<th class="px-3 py-2 font-medium">Next</th>' : ''}
              ${show('status') ? '<th class="px-3 py-2 font-medium">Status</th>' : ''}
              ${show('cost') ? '<th class="px-3 py-2 font-medium">Cost</th>' : ''}
              ${show('remarks') ? '<th class="px-3 py-2 font-medium">Remarks</th>' : ''}
              ${show('vendor') ? '<th class="px-3 py-2 font-medium">Vendor</th>' : ''}
              <th class="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            ${items.map(i => {
              const s = getStatus(i);
              return `
                <tr class="border-b border-navy-800/50 hover:bg-navy-800/30 transition">
                  ${show('name') ? `<td class="px-3 py-2"><p class="font-medium text-navy-100">${i.name}</p><p class="text-2xs text-navy-500">${DEPARTMENTS.find(d => d.id === i.dept)?.name || ''}</p></td>` : ''}
                  ${show('qty') ? `<td class="px-3 py-2 text-navy-400">${i.qty ?? '—'}</td>` : ''}
                  ${show('power') ? `<td class="px-3 py-2 text-navy-400">${i.power || '—'}</td>` : ''}
                  ${show('cycle') ? `<td class="px-3 py-2 text-navy-400">${i.cycle}</td>` : ''}
                  ${show('last') ? `<td class="px-3 py-2 text-navy-400 whitespace-nowrap">${formatDate(i.last)}</td>` : ''}
                  ${show('next') ? `<td class="px-3 py-2 whitespace-nowrap text-navy-200">${formatDate(i.next)}</td>` : ''}
                  ${show('status') ? `<td class="px-3 py-2"><span class="text-2xs font-medium px-1.5 py-0.5 rounded ${s.cls}">${s.label}</span></td>` : ''}
                  ${show('cost') ? `<td class="px-3 py-2 text-navy-400">${formatKES(estimateServiceCost(i))}</td>` : ''}
                  ${show('remarks') ? `<td class="px-3 py-2 max-w-[12rem]"><p class="text-2xs text-navy-500 truncate" title="${(i.remarks || '').replace(/"/g, '&quot;')}">${i.remarks || '—'}</p></td>` : ''}
                  ${show('vendor') ? `<td class="px-3 py-2 text-navy-400 text-2xs">${i.vendorName || '—'}</td>` : ''}
                  <td class="px-3 py-2"><button onclick="openEdit('${i.id}')" class="text-brand-500 hover:text-brand-400 text-2xs font-medium">Edit</button></td>
                </tr>
              `;
            }).join('') || `<tr><td colspan="12" class="py-10 text-center text-navy-500">No matching equipment</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCalendar() {
  const months = {};
  getVisibleEquipment().forEach(i => {
    const d = parseDate(i.next);
    if (!d) return;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!months[key]) months[key] = [];
    months[key].push({ ...i, date: d });
  });

  const sorted = Object.keys(months).sort();
  return `
    <div class="space-y-6">
      ${sorted.map(key => {
        const [y, m] = key.split('-');
        const label = new Date(y, m - 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        const items = months[key].sort((a, b) => a.date - b.date);
        return `
          <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
            <h3 class="font-semibold mb-4">${label} <span class="text-slate-500 font-normal text-sm">(${items.length})</span></h3>
            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              ${items.map(i => {
                const s = getStatus(i);
                return `
                  <div class="p-3 rounded-xl bg-slate-800/50 border border-slate-700/50 hover:border-brand-500/30 cursor-pointer transition" onclick="openEdit('${i.id}')">
                    <div class="flex justify-between items-start">
                      <p class="text-sm font-medium leading-tight">${i.name}</p>
                      <span class="text-[10px] font-medium px-1.5 py-0.5 rounded ${s.cls}">${s.label}</span>
                    </div>
                    <p class="text-xs text-slate-500 mt-1">${formatDate(i.next)} · ${DEPARTMENTS.find(d => d.id === i.dept)?.name}</p>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderReports() {
  const byCycle = {};
  EQUIPMENT.forEach(i => {
    byCycle[i.cycle] = (byCycle[i.cycle] || 0) + 1;
  });

  const compliance = Math.round(EQUIPMENT.filter(i => getStatus(i).key === 'ok').length / EQUIPMENT.length * 100);

  return `
    <div class="grid md:grid-cols-2 gap-6">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Audit Snapshot</h3>
        <div class="space-y-4">
          <div class="flex justify-between items-center py-2 border-b border-slate-800">
            <span class="text-slate-400">Overall Compliance</span>
            <span class="text-2xl font-bold ${compliance >= 80 ? 'text-emerald-400' : compliance >= 60 ? 'text-amber-400' : 'text-red-400'}">${compliance}%</span>
          </div>
          <div class="flex justify-between items-center py-2 border-b border-slate-800">
            <span class="text-slate-400">Total Tracked Assets</span>
            <span class="font-semibold">${EQUIPMENT.length}</span>
          </div>
          <div class="flex justify-between items-center py-2 border-b border-slate-800">
            <span class="text-slate-400">Departments Covered</span>
            <span class="font-semibold">9</span>
          </div>
          <div class="flex justify-between items-center py-2">
            <span class="text-slate-400">Document Version</span>
            <span class="font-semibold">1.1 · July 2026</span>
          </div>
        </div>
        <button onclick="exportCSV()" class="mt-6 w-full py-2.5 bg-brand-600 hover:bg-brand-500 text-white font-medium rounded-xl transition">Download Full CSV Report</button>
      </div>

      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Service Cycle Distribution</h3>
        <canvas id="cycleChart" height="220"></canvas>
      </div>
    </div>

    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 mt-6">
      <h3 class="font-semibold mb-3">Notes & Guidelines (from source document)</h3>
      <ul class="text-sm text-slate-400 space-y-2 list-disc list-inside">
        <li>Service cycles are minimum recommended intervals. Critical plant (generator, fire systems, cold storage, boilers, RO) may require more frequent checks during peak season.</li>
        <li>“Last Serviced” and “Next Service Date” should be updated by the Maintenance Supervisor after each completed job. Attach work orders or contractor invoices.</li>
        <li>Remarks column is for brief status notes only. Detailed fault reports live in CMMS or paper job cards.</li>
        <li>This worksheet is reviewed quarterly by the Operations Manager and annually as part of the hotel’s asset-management audit.</li>
      </ul>
    </div>
  `;
}

function renderFinance() {
  const items = EQUIPMENT.map(i => ({ ...i, cost: estimateServiceCost(i), status: getStatus(i), days: daysUntil(i.next) }));
  const totalAnnual = items.reduce((s, i) => {
    const c = i.cycle.toLowerCase();
    let factor = 1;
    if (c.includes('month') || c.includes('fortnight')) factor = 12;
    else if (c.includes('quarter')) factor = 4;
    else if (c.includes('bi-annual') || c.includes('bi annual')) factor = 2;
    else if (c.includes('annual') || c.includes('year')) factor = 1;
    else if (c.includes('200 run') || c.includes('per use')) factor = 6;
    return s + i.cost * factor;
  }, 0);
  const overdueCost = items.filter(i => i.status.key === 'overdue').reduce((s, i) => s + i.cost, 0);
  const dueSoonCost = items.filter(i => i.status.key === 'critical' || i.status.key === 'due').reduce((s, i) => s + i.cost, 0);
  const byDept = DEPARTMENTS.map(d => {
    const deptItems = items.filter(i => i.dept === d.id);
    const spend = deptItems.reduce((s, i) => s + i.cost, 0);
    return { ...d, spend, count: deptItems.length };
  }).sort((a, b) => b.spend - a.spend);

  const topCost = [...items].sort((a, b) => b.cost - a.cost).slice(0, 8);

  return `
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 fade-in">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 card-hover">
        <p class="text-xs text-slate-500 font-medium">Est. Annual Maintenance</p>
        <p class="text-2xl font-bold mt-1 text-brand-400">${formatKES(Math.round(totalAnnual))}</p>
        <p class="text-xs text-slate-500 mt-2">Based on service cycles</p>
      </div>
      <div class="bg-slate-900/80 border border-red-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-red-400/80 font-medium">Overdue Cost Risk</p>
        <p class="text-2xl font-bold mt-1 text-red-400">${formatKES(overdueCost)}</p>
        <p class="text-xs text-slate-500 mt-2">Immediate exposure</p>
      </div>
      <div class="bg-slate-900/80 border border-amber-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-amber-400/80 font-medium">Due ≤ 30 days</p>
        <p class="text-2xl font-bold mt-1 text-amber-400">${formatKES(dueSoonCost)}</p>
        <p class="text-xs text-slate-500 mt-2">Near-term cash need</p>
      </div>
      <div class="bg-slate-900/80 border border-emerald-900/40 rounded-2xl p-5 card-hover">
        <p class="text-xs text-emerald-400/80 font-medium">Budget Health</p>
        <p class="text-2xl font-bold mt-1 text-emerald-400">72%</p>
        <p class="text-xs text-slate-500 mt-2">YTD vs planned (mock)</p>
      </div>
    </div>

    <div class="grid lg:grid-cols-2 gap-6">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Cost by Department</h3>
        <div class="space-y-3">
          ${byDept.map(d => `
            <div class="flex items-center gap-3">
              <span class="text-lg w-8 text-center">${d.icon}</span>
              <div class="flex-1">
                <div class="flex justify-between text-sm mb-1">
                  <span>${d.name}</span>
                  <span class="font-medium">${formatKES(d.spend)}</span>
                </div>
                <div class="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div class="h-full bg-brand-500 rounded-full" style="width:${Math.min(100, (d.spend / (byDept[0]?.spend || 1)) * 100)}%"></div>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-4">Highest Service Cost Assets</h3>
        <div class="space-y-2 max-h-[380px] overflow-y-auto">
          ${topCost.map(i => `
            <div class="flex justify-between items-center p-2.5 rounded-xl bg-slate-800/40 hover:bg-slate-800/70 cursor-pointer" onclick="openEdit('${i.id}')">
              <div class="min-w-0">
                <p class="text-sm font-medium truncate">${i.name}</p>
                <p class="text-[10px] text-slate-500">${DEPARTMENTS.find(d => d.id === i.dept)?.name} · ${i.cycle}</p>
              </div>
              <span class="text-sm font-semibold text-brand-300 shrink-0 ml-3">${formatKES(i.cost)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
      <h3 class="font-semibold mb-2">Financial Notes</h3>
      <p class="text-sm text-slate-400">Costs are estimated service/labour + typical parts for Kenyan hospitality contractors (Nairobi / Narok region). Production version will pull actual invoices from CMMS or accounting. Overdue items carry higher risk of emergency rates (1.5–2× normal).</p>
    </div>
  `;
}

function renderReminders() {
  const candidates = EQUIPMENT
    .map(i => ({ ...i, days: daysUntil(i.next), status: getStatus(i), cost: estimateServiceCost(i) }))
    .filter(i => i.days !== null && i.days <= 21)
    .sort((a, b) => a.days - b.days);

  const sampleEmails = [
    {
      to: 'kibathi@enkipaihillhotel.co.ke',
      subject: 'LMN PPMS Reminder – Overdue & Upcoming Critical Services',
      body: `Dear Kibathi,

This is an automated reminder from LMN PPMS (Lastmile Networks).

The following equipment requires attention within the next 14 days (or is already overdue):

${candidates.slice(0, 6).map(i => `• ${i.name} (${DEPARTMENTS.find(d => d.id === i.dept)?.name}) – Next: ${formatDate(i.next)} – Est. cost: ${formatKES(i.cost)}`).join('\\n')}

Please schedule technicians or contractors and update the system after completion.

Regards,
LMN PPMS
Lastmile Networks · Planned Preventive Maintenance System`
    },
    {
      to: 'info@enkipaihillhotel.co.ke',
      subject: 'Weekly Maintenance Digest – LMN PPMS',
      body: `Hello Operations Team,

Weekly PPM summary as of 10 August 2026:

- Overdue items requiring immediate action
- Services due this week
- Estimated near-term spend: ${formatKES(candidates.reduce((s, i) => s + i.cost, 0))}

Full details are available in the LMN PPMS dashboard.

This is a sample automated reminder. In production these emails are sent via SMTP / SendGrid with work-order links.

LMN PPMS · Lastmile Networks`
    }
  ];

  return `
    <div class="grid lg:grid-cols-3 gap-6 fade-in">
      <div class="lg:col-span-2 space-y-4">
        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div class="flex items-center justify-between mb-4">
            <h3 class="font-semibold">Items needing reminders (≤ 21 days)</h3>
            <button onclick="sendSampleReminders()" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium rounded-xl transition">
              Send Sample Emails
            </button>
          </div>
          <div class="space-y-2 max-h-[420px] overflow-y-auto">
            ${candidates.length === 0 ? '<p class="text-slate-500 text-sm">No items in the reminder window.</p>' : candidates.map(i => `
              <div class="flex items-center justify-between p-3 rounded-xl bg-slate-800/50 border border-slate-700/40">
                <div class="min-w-0">
                  <p class="text-sm font-medium truncate">${i.name}</p>
                  <p class="text-[10px] text-slate-500">${DEPARTMENTS.find(d => d.id === i.dept)?.name} · ${formatDate(i.next)} · ${formatKES(i.cost)}</p>
                </div>
                <span class="text-[10px] font-medium px-2 py-0.5 rounded-md ${i.status.cls}">${i.status.label}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <h3 class="font-semibold mb-3">Sent Reminder Log (this session)</h3>
          <div id="reminderLog" class="space-y-2 text-sm text-slate-400">
            ${sentReminders.length === 0 ? '<p>No reminders sent yet. Click the button above to generate sample emails.</p>' : sentReminders.map(r => `
              <div class="p-3 rounded-lg bg-slate-800/60 border border-slate-700/50">
                <p class="text-xs text-slate-500">${r.time}</p>
                <p class="font-medium text-slate-200">To: ${r.to}</p>
                <p class="text-xs mt-1">${r.subject}</p>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div class="space-y-4">
        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <h3 class="font-semibold mb-3">Sample Email Preview</h3>
          <p class="text-xs text-slate-500 mb-3">These are the exact sample messages that would be delivered to the configured addresses.</p>
          ${sampleEmails.map((e, idx) => `
            <div class="mb-4 p-3 rounded-xl bg-slate-800/60 border border-slate-700/50">
              <p class="text-[10px] text-slate-500 uppercase">To</p>
              <p class="text-sm font-medium text-brand-300">${e.to}</p>
              <p class="text-[10px] text-slate-500 uppercase mt-2">Subject</p>
              <p class="text-sm">${e.subject}</p>
              <pre class="mt-2 text-xs text-slate-400 whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">${e.body}</pre>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderIntegrations() {
  return `
    <div class="space-y-6 fade-in">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-6">
        <h3 class="font-semibold text-lg mb-1">Third-party Integrations</h3>
        <p class="text-sm text-navy-400 mb-6">Connect LMN PPMS with the property’s core systems so maintenance stays in sync with operations and finance.</p>

        <div class="grid md:grid-cols-2 gap-5">
          <!-- eZee Absolute -->
          <div class="rounded-2xl border border-slate-700 bg-slate-800/40 p-5">
            <div class="flex items-start justify-between">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 rounded-xl bg-blue-500/20 flex items-center justify-center text-2xl">🏨</div>
                <div>
                  <p class="font-semibold">eZee Absolute</p>
                  <p class="text-xs text-slate-500">YCS / Yanolja Cloud · Hotel PMS</p>
                </div>
              </div>
              <span class="text-[10px] font-semibold px-2 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Connected</span>
            </div>
            <ul class="mt-4 space-y-2 text-sm text-slate-300">
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> Room status & occupancy sync</li>
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> Guest-room assets (locks, minifridges, TVs)</li>
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> Work-order push to front-desk notes</li>
              <li class="flex items-center gap-2"><span class="text-slate-500">○</span> Night-audit maintenance summary (coming)</li>
            </ul>
            <p class="mt-4 text-xs text-slate-500">Last sync: 10 Aug 2026 · 08:42 EAT · 39 electronic locks mapped</p>
            <button class="mt-3 w-full py-2 text-sm bg-slate-700 hover:bg-slate-600 rounded-xl transition">Configure mapping</button>
          </div>

          <!-- eZee Optimus -->
          <div class="rounded-2xl border border-slate-700 bg-slate-800/40 p-5">
            <div class="flex items-start justify-between">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 rounded-xl bg-orange-500/20 flex items-center justify-center text-2xl">🍽️</div>
                <div>
                  <p class="font-semibold">eZee Optimus</p>
                  <p class="text-xs text-slate-500">YCS · Cloud Restaurant POS</p>
                </div>
              </div>
              <span class="text-[10px] font-semibold px-2 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Connected</span>
            </div>
            <ul class="mt-4 space-y-2 text-sm text-slate-300">
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> Kitchen & bar equipment status</li>
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> POS downtime alerts → PPM tickets</li>
              <li class="flex items-center gap-2"><span class="text-emerald-400">✓</span> F&B inventory for common spare parts</li>
              <li class="flex items-center gap-2"><span class="text-slate-500">○</span> Auto-cost posting to P&L (coming)</li>
            </ul>
            <p class="mt-4 text-xs text-slate-500">Last sync: 10 Aug 2026 · 09:15 EAT · Kitchen + Gazebo assets linked</p>
            <button class="mt-3 w-full py-2 text-sm bg-slate-700 hover:bg-slate-600 rounded-xl transition">Configure mapping</button>
          </div>
        </div>
      </div>

      <div class="grid md:grid-cols-3 gap-4">
        <div class="rounded-2xl border border-dashed border-slate-700 p-5 text-center">
          <p class="text-2xl mb-2">📊</p>
          <p class="font-medium text-sm">Accounting / QuickBooks</p>
          <p class="text-xs text-slate-500 mt-1">Push actual service invoices</p>
          <button class="mt-3 px-3 py-1.5 text-xs bg-slate-800 rounded-lg text-slate-400">Coming soon</button>
        </div>
        <div class="rounded-2xl border border-dashed border-slate-700 p-5 text-center">
          <p class="text-2xl mb-2">🔧</p>
          <p class="font-medium text-sm">CMMS / UpKeep / Fiix</p>
          <p class="text-xs text-slate-500 mt-1">Two-way work orders</p>
          <button class="mt-3 px-3 py-1.5 text-xs bg-slate-800 rounded-lg text-slate-400">Coming soon</button>
        </div>
        <div class="rounded-2xl border border-dashed border-slate-700 p-5 text-center">
          <p class="text-2xl mb-2">📱</p>
          <p class="font-medium text-sm">WhatsApp Business</p>
          <p class="text-xs text-slate-500 mt-1">Technician notifications</p>
          <button class="mt-3 px-3 py-1.5 text-xs bg-slate-800 rounded-lg text-slate-400">Coming soon</button>
        </div>
      </div>

      <div class="bg-brand-950/40 border border-brand-800/40 rounded-2xl p-5">
        <p class="text-sm text-brand-200"><strong>Why these integrations matter:</strong> eZee Absolute is the hotel’s PMS of record for rooms and guests. eZee Optimus runs the restaurants and bars. Linking PPM to both means a broken lock or a failed ice machine is visible to front-desk and F&B managers in the systems they already live in — and costs can flow into the right departmental P&L.</p>
      </div>
    </div>
  `;
}

// ========== ACTIONS ==========

function setView(view, dept = null) {
  currentView = view;
  currentDept = dept;
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.remove('bg-brand-600/20', 'text-brand-400', 'border', 'border-brand-500/30');
    btn.classList.add('text-slate-400');
  });
  const active = document.querySelector(`[data-view="${view}"]`);
  if (active) {
    active.classList.add('bg-brand-600/20', 'text-brand-400', 'border', 'border-brand-500/30');
    active.classList.remove('text-slate-400');
  }
  refresh();
}

function filterDept(id) {
  currentDept = id;
  currentView = 'equipment';
  setView('equipment', id);
}

function refresh() {
  const content = document.getElementById('content');
  const title = document.getElementById('pageTitle');
  const sub = document.getElementById('pageSubtitle');

  if (currentView === 'dashboard') {
    title.textContent = 'Dashboard';
    sub.textContent = 'Real-time preventive maintenance overview · 10 Aug 2026';
    content.innerHTML = renderDashboard();
  } else if (currentView === 'equipment') {
    const deptName = currentDept ? DEPARTMENTS.find(d => d.id === currentDept)?.name : 'All Equipment';
    title.textContent = deptName;
    sub.textContent = 'Full asset register with live status';
    content.innerHTML = renderEquipment(currentDept);
  } else if (currentView === 'calendar') {
    title.textContent = 'Service Calendar';
    sub.textContent = 'Upcoming maintenance by month';
    content.innerHTML = renderCalendar();
  } else if (currentView === 'reports') {
    title.textContent = 'Audit Reports';
    sub.textContent = 'Compliance & export centre';
    content.innerHTML = renderReports();
    setTimeout(() => {
      const ctx = document.getElementById('cycleChart');
      if (ctx) {
        const counts = {};
        EQUIPMENT.forEach(i => { counts[i.cycle] = (counts[i.cycle] || 0) + 1; });
        new Chart(ctx, {
          type: 'doughnut',
          data: {
            labels: Object.keys(counts),
            datasets: [{
              data: Object.values(counts),
              backgroundColor: ['#0ea5e9', '#38bdf8', '#7dd3fc', '#bae6fd', '#0284c7', '#0369a1', '#075985', '#0c4a6e'],
              borderWidth: 0
            }]
          },
          options: {
            plugins: { legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 11 } } } },
            cutout: '60%'
          }
        });
      }
    }, 50);
  } else if (currentView === 'finance') {
    title.textContent = 'Finance & Costs';
    sub.textContent = 'Maintenance spend, risk exposure & budget view';
    content.innerHTML = renderFinance();
  } else if (currentView === 'reminders') {
    title.textContent = 'Reminders';
    sub.textContent = 'Automated email alerts for upcoming & overdue services';
    content.innerHTML = renderReminders();
  } else if (currentView === 'integrations') {
    title.textContent = 'Integrations';
    sub.textContent = 'eZee Absolute · eZee Optimus · future connectors';
    content.innerHTML = renderIntegrations();
  } else if (currentView === 'utilities') {
    title.textContent = 'Utilities & OPEX';
    sub.textContent = 'Recurring operational costs · Water · Power · Gas · Diesel · Vehicles · Renewables';
    content.innerHTML = renderUtilities();
  } else if (currentView === 'tickets') {
    title.textContent = 'Work Tickets';
    sub.textContent = currentRole === 'staff' ? 'All tickets · Assign & track' : 'Raise tickets · Your assignments';
    content.innerHTML = renderTickets();
  } else if (currentView === 'invoices') {
    title.textContent = 'Invoices';
    sub.textContent = currentRole === 'staff' ? 'Approve · Reject · Amend' : 'Raise invoices against completed work';
    content.innerHTML = renderInvoices();
  } else if (currentView === 'rates') {
    title.textContent = 'Rate Board';
    sub.textContent = 'Offer competitive service rates · Staff can accept';
    content.innerHTML = renderRates();
  } else if (currentView === 'vendors') {
    title.textContent = 'Vendors';
    sub.textContent = 'Companies assigned to equipment · Create · Delete · Assign';
    content.innerHTML = renderVendors();
  } else if (currentView === 'users') {
    title.textContent = 'Users & Privileges';
    sub.textContent = 'Create staff · Activate / deactivate · Roles & rights';
    content.innerHTML = renderUsers();
  } else if (currentView === 'backoffice') {
    title.textContent = 'Back Office';
    sub.textContent = 'Asset master · Import / export · Print · Department lists';
    content.innerHTML = renderBackOffice();
  }
}

function equipmentOptionsByDept(scopeAll = true) {
  const list = scopeAll ? EQUIPMENT : getVisibleEquipment();
  const byDept = {};
  list.forEach(i => {
    const d = DEPARTMENTS.find(x => x.id === i.dept)?.name || i.dept;
    if (!byDept[d]) byDept[d] = [];
    byDept[d].push(i);
  });
  return Object.keys(byDept).sort().map(dept =>
    `<optgroup label="${dept}">${byDept[dept].map(i =>
      `<option value="${i.id}">${i.name}</option>`
    ).join('')}</optgroup>`
  ).join('');
}

function getDayWorks() { return loadOpsData().dayworks || []; }

function renderTickets() {
  const tickets = getTickets();
  const dayworks = getDayWorks();
  const isStaff = currentRole === 'staff';
  return `
    <div class="grid lg:grid-cols-2 gap-6 fade-in">
      <div>
        <div class="flex flex-wrap gap-3 mb-3">
          <h3 class="font-semibold self-center flex-1">Work tickets</h3>
          <button onclick="document.getElementById('ticketForm').classList.toggle('hidden')" class="px-3 py-1.5 bg-brand-600 hover:bg-brand-500 text-white text-xs font-medium rounded-lg">+ Raise ticket</button>
        </div>
        <div id="ticketForm" class="hidden mb-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div>
            <label class="text-2xs text-slate-400 uppercase">Equipment (by department)</label>
            <select id="ticketEquip" class="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
              <option value="">— Select equipment —</option>
              ${equipmentOptionsByDept(true)}
            </select>
          </div>
          <div>
            <label class="text-2xs text-slate-400 uppercase">Issue / description</label>
            <input id="ticketTitle" type="text" class="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Describe the fault or service needed" />
          </div>
          <button onclick="submitTicket()" class="w-full py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium rounded-xl">Submit ticket</button>
        </div>
        <div class="bg-navy-900/70 border border-navy-800 rounded-xl overflow-hidden max-h-[420px] overflow-y-auto">
          <table class="w-full text-xs">
            <thead class="bg-navy-950/80 sticky top-0"><tr class="text-left text-2xs text-navy-500 border-b border-navy-800">
              <th class="px-3 py-2">Ticket</th><th class="px-3 py-2">Equipment</th><th class="px-3 py-2">Status</th><th class="px-3 py-2">Rating</th>
            </tr></thead>
            <tbody>
              ${tickets.length === 0 ? '<tr><td colspan="4" class="px-3 py-8 text-center text-navy-500">No tickets yet.</td></tr>' :
                tickets.slice().reverse().map(t => {
                  const canRate = isStaff && (t.status === 'completed' || t.status === 'open' || t.status === 'in_progress');
                  const canSeeRating = isStaff || (t.role === currentRole) || (t.raisedBy && true);
                  // Only the raiser (tech/contractor) and staff see the private rating remarks
                  const showRating = isStaff || t.role === currentRole;
                  const stars = t.rating ? '★'.repeat(t.rating) + '☆'.repeat(5 - t.rating) : '—';
                  return `
                  <tr class="border-b border-navy-800/50">
                    <td class="px-3 py-2"><span class="font-medium text-navy-100">${t.id}</span><br><span class="text-2xs text-navy-500">${t.title}</span>
                      ${showRating && t.ratingRemark ? `<p class="text-2xs text-amber-500/80 mt-0.5">“${t.ratingRemark}”</p>` : ''}
                    </td>
                    <td class="px-3 py-2 text-2xs text-navy-400">${t.equipmentName || '—'}</td>
                    <td class="px-3 py-2">
                      <span class="text-2xs px-1.5 py-0.5 rounded bg-navy-800 text-navy-300">${t.status}</span>
                      ${isStaff && t.status !== 'completed' ? `<button onclick="completeTicket('${t.id}')" class="block text-2xs text-brand-500 mt-1">Mark done</button>` : ''}
                    </td>
                    <td class="px-3 py-2">
                      ${showRating ? `<span class="text-amber-400/90 text-xs tracking-tight" title="${t.ratingRemark || ''}">${stars}</span>` : '<span class="text-navy-600">—</span>'}
                      ${canRate ? `<button onclick="rateTicket('${t.id}')" class="block text-2xs text-brand-500 mt-0.5">Rate</button>` : ''}
                    </td>
                  </tr>`;
                }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div class="flex flex-wrap gap-3 mb-3">
          <h3 class="font-semibold self-center flex-1">Day works / open jobs</h3>
          ${isStaff ? `<button onclick="document.getElementById('dayworkForm').classList.toggle('hidden')" class="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium rounded-lg">+ Post day work</button>` : ''}
        </div>
        ${isStaff ? `
        <div id="dayworkForm" class="hidden mb-4 bg-slate-900/80 border border-amber-900/40 rounded-2xl p-4 space-y-3">
          <input id="dwTitle" type="text" class="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Job title" />
          <textarea id="dwDesc" rows="2" class="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Description"></textarea>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="text-2xs text-slate-400">Priority</label>
              <select id="dwPriority" class="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
                <option value="low">Low</option>
                <option value="normal" selected>Normal</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div>
              <label class="text-2xs text-slate-400">Notify</label>
              <select id="dwAudience" class="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
                <option value="all">All techs & vendors</option>
                <option value="technician">Technicians only</option>
                <option value="contractor">Contractors / vendors only</option>
              </select>
            </div>
          </div>
          <button onclick="submitDayWork()" class="w-full py-2 bg-amber-600 hover:bg-amber-500 text-white text-sm font-medium rounded-xl">Post & alert</button>
        </div>` : ''}
        <div class="space-y-2 max-h-[420px] overflow-y-auto">
          ${dayworks.length === 0 ? '<p class="text-sm text-slate-500 p-4 bg-slate-900/50 rounded-xl">No open day-work jobs.</p>' :
            dayworks.slice().reverse().map(j => {
              const pCls = j.priority === 'critical' ? 'text-red-400' : j.priority === 'high' ? 'text-amber-400' : 'text-slate-400';
              return `
              <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
                <div class="flex justify-between gap-2">
                  <p class="font-medium text-sm">${j.title}</p>
                  <span class="text-[10px] font-semibold uppercase ${pCls}">${j.priority}</span>
                </div>
                <p class="text-xs text-slate-500 mt-1">${j.description || ''}</p>
                <p class="text-2xs text-slate-600 mt-1">To: ${j.audience} · ${j.date} · ${j.status}</p>
                ${currentRole !== 'staff' && j.status === 'open' ? `<button onclick="bidOnJob('${j.id}')" class="mt-2 text-xs text-brand-400">Bid on this job</button>` : ''}
              </div>`;
            }).join('')}
        </div>
      </div>
    </div>
  `;
}

function submitTicket() {
  const equipId = document.getElementById('ticketEquip')?.value;
  const title = document.getElementById('ticketTitle')?.value?.trim();
  if (!equipId) { alert('Select equipment from the list.'); return; }
  if (!title) { alert('Enter a description.'); return; }
  const eq = EQUIPMENT.find(i => i.id === equipId);
  const tickets = getTickets();
  const id = 'TKT-' + Date.now().toString().slice(-6);
  tickets.push({
    id, title, equipmentId: equipId, equipmentName: eq?.name || equipId,
    dept: eq?.dept, status: 'open',
    raisedBy: ROLE_PERMS[currentRole]?.short || currentRole,
    role: currentRole, date: new Date().toISOString().slice(0, 10),
    rating: null, ratingRemark: ''
  });
  saveOpsData({ tickets });
  alert('Ticket ' + id + ' raised.');
  refresh();
}

function completeTicket(id) {
  if (currentRole !== 'staff') return;
  const tickets = getTickets();
  const t = tickets.find(x => x.id === id);
  if (!t) return;
  t.status = 'completed';
  saveOpsData({ tickets });
  refresh();
}

function rateTicket(id) {
  if (currentRole !== 'staff') return;
  const tickets = getTickets();
  const t = tickets.find(x => x.id === id);
  if (!t) return;
  const stars = prompt('Rate work done (1–5 stars):', String(t.rating || 5));
  if (!stars) return;
  const n = Math.min(5, Math.max(1, parseInt(stars, 10)));
  if (isNaN(n)) return;
  const remark = prompt('Private remark for the vendor / technician only:', t.ratingRemark || '');
  t.rating = n;
  t.ratingRemark = remark || '';
  if (t.status !== 'completed') t.status = 'completed';
  saveOpsData({ tickets });
  alert('Rating saved. Only the assigned technician/contractor can view the remark.');
  refresh();
}

function submitDayWork() {
  if (currentRole !== 'staff') return;
  const title = document.getElementById('dwTitle')?.value?.trim();
  const description = document.getElementById('dwDesc')?.value?.trim() || '';
  const priority = document.getElementById('dwPriority')?.value || 'normal';
  const audience = document.getElementById('dwAudience')?.value || 'all';
  if (!title) { alert('Enter a job title.'); return; }
  const dayworks = getDayWorks();
  const id = 'DW-' + Date.now().toString().slice(-6);
  dayworks.push({
    id, title, description, priority, audience, status: 'open',
    postedBy: 'Staff', date: new Date().toISOString().slice(0, 10), bids: []
  });
  saveOpsData({ dayworks });
  alert('Day work ' + id + ' posted.\nAlert sent to: ' + audience + '\nPriority: ' + priority);
  refresh();
}

function bidOnJob(jobId) {
  const amount = prompt('Your bid amount (KES):');
  if (!amount || isNaN(Number(amount))) return;
  const dayworks = getDayWorks();
  const j = dayworks.find(x => x.id === jobId);
  if (!j) return;
  j.bids = j.bids || [];
  j.bids.push({
    by: ROLE_PERMS[currentRole]?.short || currentRole,
    role: currentRole,
    amount: Number(amount),
    date: new Date().toISOString().slice(0, 10)
  });
  saveOpsData({ dayworks });
  alert('Bid submitted on ' + jobId);
  refresh();
}

function renderInvoices() {
  const inv = getInvoices();
  const isStaff = currentRole === 'staff';
  return `
    <div class="flex flex-wrap gap-3 mb-4">
      ${!isStaff ? `<button onclick="raiseInvoice()" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium rounded-xl">+ Raise invoice</button>` : ''}
      <span class="text-sm text-slate-500 self-center">${inv.length} invoice(s)</span>
    </div>
    <div class="space-y-3">
      ${inv.length === 0 ? '<p class="text-slate-500 text-sm py-8 text-center">No invoices yet.</p>' :
        inv.slice().reverse().map(i => {
          const pay = i.paymentStatus || 'unpaid';
          return `
          <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
            <div class="flex flex-wrap justify-between gap-2">
              <div>
                <p class="font-semibold">${i.id} · ${formatKES(i.amendedAmount != null ? i.amendedAmount : i.amount)}</p>
                <p class="text-xs text-slate-500">${i.description || ''} · From ${i.raisedBy} (${i.role})</p>
                ${i.amendedAmount != null ? `<p class="text-xs text-amber-400 mt-0.5">Original ${formatKES(i.amount)} → Amended ${formatKES(i.amendedAmount)}</p>` : ''}
              </div>
              <div class="text-right space-y-1">
                <span class="text-[10px] px-2 py-0.5 rounded-md ${i.status === 'approved' ? 'bg-emerald-500/20 text-emerald-400' : i.status === 'rejected' ? 'bg-red-500/20 text-red-400' : i.status === 'amended' ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-800'}">${i.status}</span>
                <p class="text-[10px] text-slate-400">Payment: <strong class="${pay === 'paid' ? 'text-emerald-400' : 'text-slate-300'}">${pay}</strong></p>
              </div>
            </div>
            ${i.staffRemark ? `<p class="text-xs text-slate-400 mt-2 border-t border-slate-800 pt-2"><span class="text-slate-500">Staff remark / POP:</span> ${i.staffRemark}</p>` : ''}
            ${i.appeal ? `<p class="text-xs text-amber-300 mt-1">Appeal: ${i.appeal}</p>` : ''}
            <div class="flex flex-wrap gap-2 mt-3">
              ${isStaff ? `
                <button onclick="invoiceAction('${i.id}','approved')" class="text-xs px-2 py-1 rounded bg-emerald-600/20 text-emerald-400">Approve</button>
                <button onclick="invoiceAction('${i.id}','rejected')" class="text-xs px-2 py-1 rounded bg-red-600/20 text-red-400">Decline</button>
                <button onclick="invoiceAction('${i.id}','amend')" class="text-xs px-2 py-1 rounded bg-amber-600/20 text-amber-400">Amend</button>
                <button onclick="setPaymentStatus('${i.id}')" class="text-xs px-2 py-1 rounded bg-slate-800 text-slate-300">Payment status</button>
                <button onclick="setInvoiceRemark('${i.id}')" class="text-xs px-2 py-1 rounded bg-slate-800 text-slate-300">Remark / POP</button>
              ` : ''}
              ${!isStaff && i.status === 'amended' && !i.appeal ? `
                <button onclick="appealInvoice('${i.id}')" class="text-xs px-2 py-1 rounded bg-amber-600/20 text-amber-400">Appeal amendment</button>
              ` : ''}
            </div>
          </div>`;
        }).join('')}
    </div>
  `;
}

function raiseInvoice() {
  const amount = prompt('Invoice amount (KES):', '15000');
  if (!amount || isNaN(Number(amount))) return;
  const description = prompt('Description (ticket / work done):', 'Service labour & parts');
  if (!description) return;
  const invoices = getInvoices();
  const id = 'INV-' + Date.now().toString().slice(-6);
  invoices.push({
    id, amount: Number(amount), description, status: 'submitted',
    paymentStatus: 'unpaid', staffRemark: '', appeal: '',
    raisedBy: ROLE_PERMS[currentRole]?.short || currentRole, role: currentRole,
    date: new Date().toISOString().slice(0, 10)
  });
  saveOpsData({ invoices });
  alert('Invoice ' + id + ' submitted for approval.');
  refresh();
}

function invoiceAction(id, action) {
  if (currentRole !== 'staff') return;
  const invoices = getInvoices();
  const inv = invoices.find(i => i.id === id);
  if (!inv) return;
  if (action === 'amend') {
    const n = prompt('Amended amount (KES):', String(inv.amendedAmount != null ? inv.amendedAmount : inv.amount));
    if (!n || isNaN(Number(n))) return;
    inv.amendedAmount = Number(n);
    inv.status = 'amended';
    const remark = prompt('Remark for amendment (optional):', inv.staffRemark || '');
    if (remark != null) inv.staffRemark = remark;
    inv.appeal = '';
  } else if (action === 'approved') {
    inv.status = 'approved';
  } else if (action === 'rejected') {
    inv.status = 'rejected';
    const remark = prompt('Reason for decline (optional):', inv.staffRemark || '');
    if (remark != null) inv.staffRemark = remark;
  }
  saveOpsData({ invoices });
  refresh();
}

function setPaymentStatus(id) {
  if (currentRole !== 'staff') return;
  const inv = getInvoices().find(i => i.id === id);
  if (!inv) return;
  const s = prompt('Payment status: unpaid | partial | paid', inv.paymentStatus || 'unpaid');
  if (!s) return;
  inv.paymentStatus = s.toLowerCase();
  saveOpsData({ invoices: getInvoices().map(x => x.id === id ? inv : x) });
  refresh();
}

function setInvoiceRemark(id) {
  if (currentRole !== 'staff') return;
  const inv = getInvoices().find(i => i.id === id);
  if (!inv) return;
  const r = prompt('Staff remark / Proof of payment (POP) reference:', inv.staffRemark || '');
  if (r == null) return;
  inv.staffRemark = r;
  saveOpsData({ invoices: getInvoices().map(x => x.id === id ? inv : x) });
  refresh();
}

function appealInvoice(id) {
  if (currentRole === 'staff') return;
  const inv = getInvoices().find(i => i.id === id);
  if (!inv || inv.status !== 'amended') {
    alert('Appeals are only allowed when an invoice has been amended.');
    return;
  }
  const text = prompt('Your appeal / reason to contest the amendment:');
  if (!text) return;
  inv.appeal = text;
  inv.status = 'appeal';
  saveOpsData({ invoices: getInvoices().map(x => x.id === id ? inv : x) });
  alert('Appeal submitted for staff review.');
  refresh();
}

function renderRates() {
  const rates = getRateOffers();
  const isStaff = currentRole === 'staff';
  // Published rates (staff-set) vs bids on open jobs
  const published = rates.filter(r => r.type === 'published' || r.status === 'published');
  const bids = rates.filter(r => r.type === 'bid' || (!r.type && r.status !== 'published'));
  return `
    <div class="space-y-6 fade-in">
      <div>
        <div class="flex flex-wrap gap-3 mb-3">
          <h3 class="font-semibold flex-1">Published service rates</h3>
          ${isStaff ? `<button onclick="publishRate()" class="px-3 py-1.5 bg-brand-600 hover:bg-brand-500 text-white text-xs font-medium rounded-lg">+ Set / amend rate</button>` : ''}
        </div>
        <p class="text-xs text-slate-500 mb-3">${isStaff ? 'Only operations / approved staff can set or amend published rates.' : 'View rates set by operations. Bid on open day-work jobs from Work Tickets.'}</p>
        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
          <table class="w-full text-sm">
            <thead class="bg-slate-900"><tr class="text-left text-xs text-slate-500 border-b border-slate-800">
              <th class="px-4 py-3">Equipment / service</th><th class="px-4 py-3">Rate (KES)</th><th class="px-4 py-3">Cycle</th><th class="px-4 py-3">${isStaff ? 'Actions' : ''}</th>
            </tr></thead>
            <tbody>
              ${published.length === 0 ? '<tr><td colspan="4" class="px-4 py-8 text-center text-slate-500">No published rates yet. Staff can set them.</td></tr>' :
                published.slice().reverse().map(r => `
                  <tr class="border-b border-slate-800/40">
                    <td class="px-4 py-3">${r.equipmentName}</td>
                    <td class="px-4 py-3 font-medium">${formatKES(r.amount)}</td>
                    <td class="px-4 py-3 text-slate-400">${r.cycleNote || '—'}</td>
                    <td class="px-4 py-3">${isStaff ? `<button onclick="amendPublishedRate('${r.id}')" class="text-xs text-amber-400">Amend</button>` : ''}</td>
                  </tr>
                `).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <h3 class="font-semibold mb-2">Bids on open jobs</h3>
        <p class="text-xs text-slate-500 mb-3">Technicians and contractors bid on day-work jobs posted by operations.</p>
        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
          <table class="w-full text-sm">
            <thead class="bg-slate-900"><tr class="text-left text-xs text-slate-500 border-b border-slate-800">
              <th class="px-4 py-3">Job / equipment</th><th class="px-4 py-3">Bid</th><th class="px-4 py-3">From</th><th class="px-4 py-3">Status</th>
            </tr></thead>
            <tbody>
              ${bids.length === 0 ? '<tr><td colspan="4" class="px-4 py-8 text-center text-slate-500">No bids yet. Open jobs appear under Work Tickets → Day works.</td></tr>' :
                bids.slice().reverse().map(r => `
                  <tr class="border-b border-slate-800/40">
                    <td class="px-4 py-3">${r.equipmentName || r.jobTitle || '—'}</td>
                    <td class="px-4 py-3 font-medium">${formatKES(r.amount)}</td>
                    <td class="px-4 py-3 text-slate-400">${r.offeredBy} (${r.role})</td>
                    <td class="px-4 py-3"><span class="text-[10px] px-2 py-0.5 rounded bg-slate-800">${r.status}</span></td>
                  </tr>
                `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function publishRate() {
  if (currentRole !== 'staff') { alert('Only operations staff can set published rates.'); return; }
  const sel = prompt('Equipment id from list is selected via UI — enter equipment name fragment or use index.\\nOpen console for full list, or type equipment name:');
  // Use dropdown approach via temporary select in prompt-less flow
  const wrap = document.createElement('div');
  const eqId = window.prompt; // fallback
  const options = EQUIPMENT.map(i => i.id + ' — ' + i.name).join('\\n');
  const pick = prompt('Enter equipment ID (e.g. k01):\\n\\n' + EQUIPMENT.slice(0, 12).map(i => i.id + ' = ' + i.name).join('\\n') + '\\n...');
  if (!pick) return;
  const eq = EQUIPMENT.find(i => i.id === pick.trim() || i.name.toLowerCase() === pick.trim().toLowerCase());
  if (!eq) { alert('Equipment not found. Use an id like k01, o01, r01.'); return; }
  const amount = prompt('Published rate (KES):', String(estimateServiceCost(eq)));
  if (!amount || isNaN(Number(amount))) return;
  const rates = getRateOffers();
  rates.push({
    id: 'PUB-' + Date.now().toString().slice(-6),
    type: 'published', status: 'published',
    equipmentId: eq.id, equipmentName: eq.name,
    amount: Number(amount), cycleNote: eq.cycle,
    offeredBy: 'Operations', role: 'staff',
    date: new Date().toISOString().slice(0, 10)
  });
  saveOpsData({ rates });
  alert('Rate published for ' + eq.name);
  refresh();
}

function amendPublishedRate(id) {
  if (currentRole !== 'staff') return;
  const rates = getRateOffers();
  const r = rates.find(x => x.id === id);
  if (!r) return;
  const n = prompt('New rate (KES):', String(r.amount));
  if (!n || isNaN(Number(n))) return;
  r.amount = Number(n);
  r.date = new Date().toISOString().slice(0, 10);
  saveOpsData({ rates });
  refresh();
}

function rateAction(id, status) {
  if (currentRole !== 'staff') return;
  const rates = getRateOffers();
  const r = rates.find(x => x.id === id);
  if (!r) return;
  r.status = status;
  saveOpsData({ rates });
  refresh();
}

function renderVendors() {
  const vendors = getVendors();
  return `
    <div class="flex gap-3 mb-4">
      <button onclick="addVendor()" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium rounded-xl">+ Add vendor</button>
    </div>
    <div class="grid md:grid-cols-2 gap-4">
      ${vendors.filter(v => v.active !== false).map(v => `
        <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div class="flex justify-between items-start">
            <div>
              <p class="font-semibold">${v.name}</p>
              <p class="text-xs text-slate-500 mt-1">${v.contact || ''} · ${v.email || ''}</p>
              <p class="text-xs text-slate-500">${v.phone || ''}</p>
              <p class="text-xs text-brand-400 mt-2">${v.specialties || ''}</p>
            </div>
            <button onclick="deleteVendor('${v.id}')" class="text-xs text-red-400 hover:text-red-300">Delete</button>
          </div>
          <button onclick="assignVendorToEquipment('${v.id}')" class="mt-3 text-xs text-brand-400">Assign to equipment →</button>
        </div>
      `).join('') || '<p class="text-slate-500">No vendors yet.</p>'}
    </div>
  `;
}

function addVendor() {
  const name = prompt('Vendor company name:');
  if (!name) return;
  const contact = prompt('Contact person:', '') || '';
  const email = prompt('Email:', '') || '';
  const phone = prompt('Phone:', '') || '';
  const specialties = prompt('Specialties:', '') || '';
  const vendors = getVendors();
  vendors.push({ id: 'v' + Date.now(), name, contact, email, phone, specialties, active: true });
  saveOpsData({ vendors });
  refresh();
}

function deleteVendor(id) {
  if (!confirm('Delete this vendor?')) return;
  const vendors = getVendors().map(v => v.id === id ? { ...v, active: false } : v);
  saveOpsData({ vendors });
  refresh();
}

function assignVendorToEquipment(vendorId) {
  const vendors = getVendors();
  const v = vendors.find(x => x.id === vendorId);
  const items = EQUIPMENT;
  const names = items.map((i, idx) => `${idx + 1}. ${i.name}`).slice(0, 25).join('\\n');
  const pick = prompt(`Assign ${v?.name} to equipment (number):\\n${names}`);
  if (!pick) return;
  const idx = parseInt(pick, 10) - 1;
  if (isNaN(idx) || !items[idx]) return;
  items[idx].vendorId = vendorId;
  items[idx].vendorName = v?.name;
  alert(`Assigned ${v?.name} to ${items[idx].name}`);
  // persist remark
  if (items[idx].remarks) items[idx].remarks += ` | Vendor: ${v?.name}`;
  else items[idx].remarks = `Vendor: ${v?.name}`;
  saveData();
}

function renderUsers() {
  const users = getUsers();
  return `
    <div class="flex flex-wrap gap-3 mb-4">
      <button onclick="document.getElementById('userCreateForm').classList.toggle('hidden')" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold rounded-xl shadow-md shadow-brand-900/20">+ Create user</button>
      <span class="text-sm text-slate-500 self-center">${users.length} accounts</span>
    </div>
    <div id="userCreateForm" class="hidden mb-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-4 grid md:grid-cols-2 gap-3">
      <input id="nuName" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Full name or company name" />
      <input id="nuEmail" type="email" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Email" />
      <select id="nuRole" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
        <option value="staff">Staff / Operations</option>
        <option value="technician">Technician (individual)</option>
        <option value="contractor">Contractor (company)</option>
      </select>
      <div class="text-xs text-slate-400 flex flex-wrap gap-3 items-center">
        <label class="flex items-center gap-1"><input type="checkbox" id="nuPrivUsers" class="rounded" /> Manage users</label>
        <label class="flex items-center gap-1"><input type="checkbox" id="nuPrivVendors" class="rounded" /> Manage vendors</label>
        <label class="flex items-center gap-1"><input type="checkbox" id="nuPrivInv" class="rounded" checked /> Approve invoices</label>
        <label class="flex items-center gap-1"><input type="checkbox" id="nuPrivAssets" class="rounded" checked /> Manage assets</label>
      </div>
      <button onclick="createUserAccount()" class="md:col-span-2 py-2.5 bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold rounded-xl">Save user</button>
    </div>
    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
      <table class="w-full text-sm">
        <thead class="bg-slate-900"><tr class="text-left text-xs text-slate-500 border-b border-slate-800">
          <th class="px-4 py-3">Name / Company</th><th class="px-4 py-3">Role</th><th class="px-4 py-3">Rights</th><th class="px-4 py-3">Status</th><th class="px-4 py-3">Actions</th>
        </tr></thead>
        <tbody>
          ${users.map(u => `
            <tr class="border-b border-slate-800/40 ${u.active === false ? 'opacity-50' : ''}">
              <td class="px-4 py-3 font-medium">${u.companyName || u.name}<br><span class="text-xs text-slate-500">${u.email}</span>
                <span class="text-2xs text-slate-600 block">${u.accountType === 'company' ? 'Company' : 'Individual'}</span></td>
              <td class="px-4 py-3">${u.role}</td>
              <td class="px-4 py-3 text-xs text-slate-400">${Object.keys(u.privileges || {}).filter(k => u.privileges[k]).map(k => k.replace(/_/g,' ')).join(', ') || '—'}</td>
              <td class="px-4 py-3">${u.active !== false ? '<span class="text-emerald-400 text-xs font-medium">Active</span>' : '<span class="text-red-400 text-xs">Inactive</span>'}</td>
              <td class="px-4 py-3 space-x-2 whitespace-nowrap">
                <button onclick="toggleUserActive('${u.id}')" class="text-xs text-brand-400">${u.active !== false ? 'Deactivate' : 'Activate'}</button>
                <button onclick="editUserPrivileges('${u.id}')" class="text-xs text-amber-400">Rights</button>
                <button onclick="deleteUserAccount('${u.id}')" class="text-xs text-red-400">Delete</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function createUserAccount() {
  if (currentRole !== 'staff') return;
  const name = document.getElementById('nuName')?.value?.trim();
  const email = document.getElementById('nuEmail')?.value?.trim();
  const role = document.getElementById('nuRole')?.value || 'technician';
  if (!name || !email) { alert('Name and email are required.'); return; }
  const privileges = {
    manage_users: !!document.getElementById('nuPrivUsers')?.checked,
    manage_vendors: !!document.getElementById('nuPrivVendors')?.checked,
    approve_invoices: !!document.getElementById('nuPrivInv')?.checked,
    manage_assets: !!document.getElementById('nuPrivAssets')?.checked,
    delete_vendors: !!document.getElementById('nuPrivVendors')?.checked
  };
  const users = getUsers();
  users.push({
    id: 'u' + Date.now(),
    name,
    companyName: role === 'contractor' ? name : '',
    email,
    role,
    accountType: role === 'contractor' ? 'company' : 'individual',
    privileges: role === 'staff' ? privileges : {},
    active: true
  });
  saveOpsData({ users });
  alert('User created: ' + email);
  refresh();
}

function toggleUserActive(id) {
  if (currentRole !== 'staff') return;
  const users = getUsers().map(u => u.id === id ? { ...u, active: u.active === false } : u);
  saveOpsData({ users });
  refresh();
}

function editUserPrivileges(id) {
  if (currentRole !== 'staff') return;
  const users = getUsers();
  const u = users.find(x => x.id === id);
  if (!u || u.role !== 'staff') { alert('Detailed rights apply to staff accounts. Change role via create flow for others.'); return; }
  const keys = ['manage_users', 'manage_vendors', 'approve_invoices', 'manage_assets', 'delete_vendors'];
  const next = {};
  keys.forEach(k => {
    next[k] = confirm('Grant right: ' + k.replace(/_/g, ' ') + '? (OK = yes, Cancel = no)');
  });
  u.privileges = next;
  saveOpsData({ users });
  refresh();
}

function deleteUserAccount(id) {
  if (currentRole !== 'staff') return;
  if (!confirm('Permanently remove this user from the property list?')) return;
  saveOpsData({ users: getUsers().filter(u => u.id !== id) });
  refresh();
}

function renderBackOffice() {
  if (currentRole !== 'staff') {
    return '<p class="text-slate-400">Back Office is restricted to operations staff.</p>';
  }
  const deptFilter = window._boDept || 'all';
  let items = EQUIPMENT.slice();
  if (deptFilter !== 'all') items = items.filter(i => i.dept === deptFilter);

  const deptOpts = `<option value="all">All departments</option>` +
    DEPARTMENTS.map(d => `<option value="${d.id}" ${deptFilter === d.id ? 'selected' : ''}>${d.name}</option>`).join('');

  return `
    <div class="space-y-5 fade-in">
      <div class="flex flex-wrap gap-2 items-center">
        <select id="boDept" onchange="window._boDept=this.value;refresh()" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
          ${deptOpts}
        </select>
        <button onclick="document.getElementById('boAddForm').classList.toggle('hidden')" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold rounded-xl shadow-md shadow-brand-900/20">+ Add asset</button>
        <button onclick="exportAssetsExcel()" class="px-3 py-2 bg-navy-800 hover:bg-navy-700 border border-navy-700 text-xs rounded-lg">Export Excel</button>
        <button onclick="printAssetsPdf()" class="px-3 py-2 bg-navy-800 hover:bg-navy-700 border border-navy-700 text-xs rounded-lg">Print / PDF</button>
        <label class="px-3 py-2 bg-navy-800 hover:bg-navy-700 border border-navy-700 text-xs rounded-lg cursor-pointer">
          Import Excel
          <input type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="hidden" onchange="importAssetsExcel(event)" />
        </label>
        <span class="text-xs text-slate-500 ml-auto">${items.length} items</span>
      </div>

      <div id="boAddForm" class="hidden bg-slate-900/80 border border-slate-800 rounded-2xl p-4 grid md:grid-cols-3 gap-3">
        <select id="boNewDept" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
          ${DEPARTMENTS.map(d => `<option value="${d.id}">${d.name}</option>`).join('')}
        </select>
        <input id="boNewName" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm md:col-span-2" placeholder="Asset / item name" />
        <input id="boNewQty" type="number" value="1" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Qty" />
        <select id="boNewCycle" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm">
          <option>Weekly</option><option>Monthly</option><option selected>Quarterly</option><option>Semi-Annual</option><option>Annual</option>
        </select>
        <input id="boNewPower" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Power / capacity (optional)" />
        <input id="boNewLast" type="date" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
        <input id="boNewNext" type="date" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
        <input id="boNewCost" type="number" class="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm" placeholder="Est. service cost (KES)" />
        <button onclick="addBackOfficeAsset()" class="md:col-span-3 py-2.5 bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold rounded-xl">Save asset to department list</button>
      </div>

      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden max-h-[520px] overflow-y-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-900 sticky top-0"><tr class="text-left text-xs text-slate-500 border-b border-slate-800">
            <th class="px-3 py-2">ID</th><th class="px-3 py-2">Department</th><th class="px-3 py-2">Name</th><th class="px-3 py-2">Cycle</th><th class="px-3 py-2">Next</th><th class="px-3 py-2">Actions</th>
          </tr></thead>
          <tbody>
            ${items.map(i => {
              const dname = DEPARTMENTS.find(d => d.id === i.dept)?.name || i.dept;
              return `<tr class="border-b border-slate-800/40 hover:bg-slate-800/30">
                <td class="px-3 py-2 text-xs text-slate-500">${i.id}</td>
                <td class="px-3 py-2 text-xs">${dname}</td>
                <td class="px-3 py-2 font-medium">${i.name}</td>
                <td class="px-3 py-2 text-xs">${i.cycle}</td>
                <td class="px-3 py-2 text-xs">${i.next || '—'}</td>
                <td class="px-3 py-2 whitespace-nowrap">
                  <button onclick="editBackOfficeAsset('${i.id}')" class="text-xs text-brand-400 mr-2">Edit</button>
                  <button onclick="deleteBackOfficeAsset('${i.id}')" class="text-xs text-red-400">Delete</button>
                </td>
              </tr>`;
            }).join('') || '<tr><td colspan="6" class="px-3 py-10 text-center text-slate-500">No assets in this department.</td></tr>'}
          </tbody>
        </table>
      </div>
      <p class="text-2xs text-navy-500">Import accepts <strong>.xlsx / .xls / .csv</strong> with columns: id, dept, name, qty, power, cycle, last, next, cost, remarks (header names are flexible). Export downloads a true Excel .xlsx file.</p>
    </div>
  `;
}

function addBackOfficeAsset() {
  if (currentRole !== 'staff') return;
  const name = document.getElementById('boNewName')?.value?.trim();
  if (!name) { alert('Asset name is required.'); return; }
  const dept = document.getElementById('boNewDept')?.value || 'ops';
  const id = dept.slice(0, 1) + Date.now().toString().slice(-5);
  EQUIPMENT.push({
    id,
    dept,
    name,
    qty: Number(document.getElementById('boNewQty')?.value) || 1,
    power: document.getElementById('boNewPower')?.value || '',
    cycle: document.getElementById('boNewCycle')?.value || 'Quarterly',
    last: document.getElementById('boNewLast')?.value || null,
    next: document.getElementById('boNewNext')?.value || null,
    cost: Number(document.getElementById('boNewCost')?.value) || 0,
    remarks: ''
  });
  saveData();
  alert('Asset added: ' + name);
  refresh();
}

function editBackOfficeAsset(id) {
  if (currentRole !== 'staff') return;
  const item = EQUIPMENT.find(i => i.id === id);
  if (!item) return;
  const name = prompt('Name:', item.name);
  if (name == null) return;
  item.name = name.trim() || item.name;
  const cycle = prompt('Cycle (Weekly/Monthly/Quarterly/Semi-Annual/Annual):', item.cycle);
  if (cycle) item.cycle = cycle;
  const next = prompt('Next service (YYYY-MM-DD):', item.next || '');
  if (next != null) item.next = next || null;
  const cost = prompt('Est. cost KES:', String(item.cost || estimateServiceCost(item)));
  if (cost && !isNaN(Number(cost))) item.cost = Number(cost);
  saveData();
  refresh();
}

function deleteBackOfficeAsset(id) {
  if (currentRole !== 'staff') return;
  if (!confirm('Remove this asset from the department list?')) return;
  const idx = EQUIPMENT.findIndex(i => i.id === id);
  if (idx >= 0) EQUIPMENT.splice(idx, 1);
  saveData();
  refresh();
}

function exportAssetsExcel() {
  const headers = ['id', 'dept', 'name', 'qty', 'power', 'cycle', 'last', 'next', 'cost', 'remarks'];
  const rows = EQUIPMENT.map(i => {
    const o = {};
    headers.forEach(h => { o[h] = i[h] == null ? '' : i[h]; });
    return o;
  });
  if (typeof XLSX !== 'undefined') {
    const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Assets');
    XLSX.writeFile(wb, 'LMN_PPMS_assets_' + (currentProperty?.code || 'export') + '.xlsx');
    return;
  }
  const csvRows = rows.map(r => headers.map(h => {
    let v = String(r[h] ?? '');
    if (v.includes(',') || v.includes('"')) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }).join(','));
  const blob = new Blob(['\uFEFF' + headers.join(',') + '\n' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'LMN_PPMS_assets_' + (currentProperty?.code || 'export') + '.csv';
  a.click();
}

function printAssetsPdf() {
  const prop = currentProperty?.name || 'Property';
  const rows = EQUIPMENT.map(i => {
    const d = DEPARTMENTS.find(x => x.id === i.dept)?.name || i.dept;
    return `<tr><td>${i.id}</td><td>${d}</td><td>${i.name}</td><td>${i.cycle}</td><td>${i.last || ''}</td><td>${i.next || ''}</td><td>${i.cost || ''}</td></tr>`;
  }).join('');
  const w = window.open('', '_blank');
  w.document.write(`<!DOCTYPE html><html><head><title>LMN PPMS Assets — ${prop}</title>
    <style>body{font-family:Inter,system-ui,sans-serif;font-size:11px;color:#1a242c}h1{font-size:16px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #c8d2dc;padding:5px;text-align:left}th{background:#e4e9ee}</style></head>
    <body><h1>LMN PPMS — Asset register</h1><p>${prop} · ${new Date().toLocaleString()}</p>
    <table><thead><tr><th>ID</th><th>Dept</th><th>Name</th><th>Cycle</th><th>Last</th><th>Next</th><th>Cost</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <script>window.onload=function(){window.print()}<\/script></body></html>`);
  w.document.close();
}

function importAssetsExcel(ev) {
  if (currentRole !== 'staff') return;
  const file = ev.target.files?.[0];
  if (!file) return;
  const fname = (file.name || '').toLowerCase();

  const applyRows = (rows) => {
    let added = 0, updated = 0;
    const deptMap = {
      kitchen: 'kitchen', housekeeping: 'housekeeping', ops: 'ops', operations: 'ops',
      maintenance: 'ops', rooms: 'rooms', pool: 'pool', gym: 'pool', security: 'security',
      garden: 'garden', admin: 'admin', gazebo: 'gazebo', restaurant: 'gazebo', restaurants: 'gazebo'
    };
    rows.forEach((row, li) => {
      const norm = {};
      Object.keys(row).forEach(k => { norm[String(k).trim().toLowerCase()] = row[k]; });
      const assetName = norm.name || norm.equipment || norm.item || norm.asset;
      if (!assetName && !norm.id) return;
      let dept = String(norm.dept || norm.department || 'ops').toLowerCase().trim();
      dept = deptMap[dept] || (DEPARTMENTS.find(d => d.id === dept || d.name.toLowerCase() === dept) ? (DEPARTMENTS.find(d => d.id === dept || d.name.toLowerCase() === dept).id) : 'ops');
      const id = String(norm.id || ('imp' + Date.now() + li));
      const payload = {
        id,
        dept,
        name: String(assetName),
        qty: Number(norm.qty || norm.quantity) || 1,
        power: String(norm.power || norm.capacity || ''),
        cycle: String(norm.cycle || norm.frequency || 'Quarterly'),
        last: norm.last || norm.last_service || norm.lastserviced || null,
        next: norm.next || norm.next_service || norm.nextservice || null,
        cost: Number(norm.cost || norm.estimated_cost || 0) || 0,
        remarks: String(norm.remarks || norm.notes || '')
      };
      if (payload.last && typeof payload.last !== 'string') payload.last = new Date(payload.last).toISOString().slice(0, 10);
      if (payload.next && typeof payload.next !== 'string') payload.next = new Date(payload.next).toISOString().slice(0, 10);
      const existing = EQUIPMENT.find(e => e.id === id || e.name.toLowerCase() === payload.name.toLowerCase());
      if (existing) {
        Object.assign(existing, payload, { id: existing.id });
        updated++;
      } else {
        EQUIPMENT.push(payload);
        added++;
      }
    });
    saveData();
    alert('Import complete.\nAdded: ' + added + '\nUpdated: ' + updated);
    refresh();
  };

  if ((fname.endsWith('.xlsx') || fname.endsWith('.xls')) && typeof XLSX !== 'undefined') {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array', cellDates: true });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
        if (!rows.length) { alert('Spreadsheet has no data rows.'); return; }
        applyRows(rows);
      } catch (err) {
        alert('Excel import failed: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  } else {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '').replace(/^\uFEFF/, '');
        const lines = text.split(/\r?\n/).filter(Boolean);
        if (lines.length < 2) { alert('File has no data rows.'); return; }
        const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
        const rows = [];
        for (let li = 1; li < lines.length; li++) {
          const cols = lines[li].match(/("([^"]|"")*"|[^,]*)/g)?.map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"').trim()) || lines[li].split(',');
          const row = {};
          headers.forEach((h, i) => { row[h] = cols[i] || ''; });
          rows.push(row);
        }
        applyRows(rows);
      } catch (err) {
        alert('Import failed: ' + err.message);
      }
    };
    reader.readAsText(file);
  }
  ev.target.value = '';
}

function showInstallHelp() {
  document.getElementById('installHelpModal')?.classList.remove('hidden');
}

function renderUtilities() {
  const totalMonth = UTILITIES.reduce((s, u) => s + (u.lastCost > 0 ? u.lastCost : 0), 0);
  const savings = UTILITIES.filter(u => u.lastCost < 0).reduce((s, u) => s + u.lastCost, 0);
  const byCat = {};
  UTILITIES.forEach(u => {
    if (!byCat[u.category]) byCat[u.category] = 0;
    byCat[u.category] += u.lastCost;
  });

  return `
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 fade-in">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <p class="text-xs text-slate-500">Latest period OPEX</p>
        <p class="text-2xl font-bold mt-1 text-brand-400">${formatKES(totalMonth)}</p>
        <p class="text-xs text-slate-500 mt-1">Excl. solar credit</p>
      </div>
      <div class="bg-slate-900/80 border border-emerald-900/40 rounded-2xl p-5">
        <p class="text-xs text-emerald-400/80">Renewable savings</p>
        <p class="text-2xl font-bold mt-1 text-emerald-400">${formatKES(Math.abs(savings))}</p>
        <p class="text-xs text-slate-500 mt-1">Solar water heating credit</p>
      </div>
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <p class="text-xs text-slate-500">Utility lines tracked</p>
        <p class="text-2xl font-bold mt-1">${UTILITIES.length}</p>
        <p class="text-xs text-slate-500 mt-1">Water · Power · Gas · Diesel · Vehicles</p>
      </div>
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <p class="text-xs text-slate-500">Next due items</p>
        <p class="text-2xl font-bold mt-1">${UTILITIES.filter(u => daysUntil(u.nextDue) !== null && daysUntil(u.nextDue) <= 14).length}</p>
        <p class="text-xs text-slate-500 mt-1">Within 14 days</p>
      </div>
    </div>

    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-900">
            <tr class="text-left text-xs text-slate-500 border-b border-slate-800">
              <th class="px-4 py-3 font-medium">Category</th>
              <th class="px-4 py-3 font-medium">Utility / Item</th>
              <th class="px-4 py-3 font-medium">Cycle</th>
              <th class="px-4 py-3 font-medium">Last reading</th>
              <th class="px-4 py-3 font-medium">Last cost</th>
              <th class="px-4 py-3 font-medium">Next due</th>
              <th class="px-4 py-3 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody>
            ${UTILITIES.map(u => {
              const days = daysUntil(u.nextDue);
              const statusCls = days !== null && days < 0 ? 'text-red-400' : days !== null && days <= 7 ? 'text-amber-400' : 'text-slate-300';
              return `
                <tr class="border-b border-slate-800/40 hover:bg-slate-800/30">
                  <td class="px-4 py-3"><span class="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-800 text-slate-300">${u.category}</span></td>
                  <td class="px-4 py-3 font-medium">${u.name}</td>
                  <td class="px-4 py-3 text-slate-400">${u.cycle}</td>
                  <td class="px-4 py-3 text-slate-400">${u.lastReading} ${u.unit}<br><span class="text-[10px]">${formatDate(u.lastDate)}</span></td>
                  <td class="px-4 py-3 font-medium ${u.lastCost < 0 ? 'text-emerald-400' : ''}">${formatKES(u.lastCost)}</td>
                  <td class="px-4 py-3 ${statusCls}">${formatDate(u.nextDue)}</td>
                  <td class="px-4 py-3 text-xs text-slate-500 max-w-[180px] truncate">${u.notes}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid md:grid-cols-2 gap-4">
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-3">Spend by category (latest period)</h3>
        <div class="space-y-2">
          ${Object.entries(byCat).map(([cat, val]) => `
            <div class="flex justify-between text-sm">
              <span class="text-slate-400">${cat}</span>
              <span class="font-medium ${val < 0 ? 'text-emerald-400' : ''}">${formatKES(val)}</span>
            </div>
          `).join('')}
        </div>
      </div>
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
        <h3 class="font-semibold mb-3">Why track utilities here?</h3>
        <p class="text-sm text-slate-400 leading-relaxed">Recurring OPEX (power, water, gas, diesel, vehicle fuel) is tightly coupled to maintenance. A spike in generator diesel often signals a grid outage or a failing asset. Solar credits reduce the electricity line. Putting utilities next to PPM gives Operations a single place to see both planned maintenance spend and the variable costs that plant reliability affects.</p>
      </div>
    </div>

    ${renderInternetMonitor()}
  `;
}

function getStoredPublicIp() {
  const key = 'lmn_public_ip_' + (currentProperty?.code || 'default');
  return localStorage.getItem(key) || internetMonitorState.ip || '';
}

function renderInternetMonitor() {
  const ip = getStoredPublicIp();
  const st = internetMonitorState;
  const statusColor = st.status === 'online' ? 'text-emerald-400' : st.status === 'offline' ? 'text-red-400' : 'text-slate-400';
  const statusLabel = st.status === 'online' ? 'Online' : st.status === 'offline' ? 'Unreachable / Offline' : 'Not monitoring';
  const hist = (st.history || []).slice(-12).reverse();

  return `
    <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 mt-4">
      <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 class="font-semibold">Internet access monitor</h3>
          <p class="text-xs text-slate-500 mt-1">Enter the property public IP. The system checks reachability every 30 seconds while this page is open.</p>
        </div>
        <span class="text-sm font-semibold ${statusColor}">● ${statusLabel}${st.latencyMs != null ? ' · ' + st.latencyMs + ' ms' : ''}</span>
      </div>
      <div class="flex flex-wrap gap-2 items-center">
        <input id="publicIpInput" type="text" value="${ip}" placeholder="e.g. 41.90.xx.xx or hostname" class="flex-1 min-w-[200px] bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/50" />
        <button onclick="startInternetMonitor()" class="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium rounded-xl">Start monitoring</button>
        <button onclick="stopInternetMonitor()" class="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-xl">Stop</button>
        <button onclick="runInternetCheckOnce()" class="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-xl">Check now</button>
      </div>
      <p class="text-2xs text-slate-500 mt-2">Browser security prevents true ICMP ping. Checks use HTTPS connectivity probes (timeout 8s). For always-on monitoring from a server, use a Supabase Edge Function or external uptime agent.</p>
      ${hist.length ? `
        <div class="mt-4 max-h-36 overflow-y-auto space-y-1">
          ${hist.map(h => `<div class="text-xs flex justify-between gap-2 ${h.ok ? 'text-emerald-400/90' : 'text-red-400/90'}"><span>${h.time}</span><span>${h.ok ? 'OK' : 'FAIL'}${h.ms != null ? ' · ' + h.ms + 'ms' : ''} · ${h.detail || ''}</span></div>`).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

function startInternetMonitor() {
  const input = document.getElementById('publicIpInput');
  const ip = (input?.value || '').trim();
  if (!ip) { alert('Enter a public IP address or hostname first.'); return; }
  const key = 'lmn_public_ip_' + (currentProperty?.code || 'default');
  localStorage.setItem(key, ip);
  internetMonitorState.ip = ip;
  stopInternetMonitor();
  runInternetCheckOnce();
  internetMonitorTimer = setInterval(runInternetCheckOnce, 30000);
  if (currentView === 'utilities') {
    // keep monitoring; light UI update on each check
  }
  alert('Monitoring started for ' + ip + ' (every 30s while this session is open).');
}

function stopInternetMonitor() {
  if (internetMonitorTimer) {
    clearInterval(internetMonitorTimer);
    internetMonitorTimer = null;
  }
}

async function runInternetCheckOnce() {
  const input = document.getElementById('publicIpInput');
  const ip = (input?.value || getStoredPublicIp() || '').trim();
  if (!ip) return;
  internetMonitorState.ip = ip;
  const started = performance.now();
  let ok = false;
  let detail = '';
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8000);
    try {
      await fetch('https://' + ip.replace(/^https?:\/\//, ''), { method: 'HEAD', mode: 'no-cors', signal: controller.signal, cache: 'no-store' });
      clearTimeout(t);
      ok = true;
      detail = 'https probe';
    } catch (e1) {
      clearTimeout(t);
      try {
        await new Promise((resolve, reject) => {
          const img = new Image();
          const timer = setTimeout(() => { img.src = ''; reject(new Error('timeout')); }, 8000);
          img.onload = () => { clearTimeout(timer); resolve(); };
          img.onerror = () => { clearTimeout(timer); resolve(); };
          img.src = 'http://' + ip.replace(/^https?:\/\//, '') + '/favicon.ico?' + Date.now();
        });
        ok = true;
        detail = 'http probe';
      } catch (e2) {
        ok = false;
        detail = (e1.name === 'AbortError' ? 'timeout' : 'unreachable');
      }
    }
  } catch (e) {
    ok = false;
    detail = e.message || 'error';
  }
  const ms = Math.round(performance.now() - started);
  internetMonitorState.status = ok ? 'online' : 'offline';
  internetMonitorState.latencyMs = ok ? ms : null;
  internetMonitorState.lastCheck = new Date().toISOString();
  internetMonitorState.history = [...(internetMonitorState.history || []), {
    time: new Date().toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    ok, ms: ok ? ms : null, detail
  }].slice(-40);

  if (currentView === 'utilities') refresh();
}

function sendSampleReminders() {
  const now = new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
  const entries = [
    { to: 'kibathi@enkipaihillhotel.co.ke', subject: 'PPM Reminder – Overdue & Upcoming Critical Services (Enkipai Hill Hotel)', time: now },
    { to: 'info@enkipaihillhotel.co.ke', subject: 'Weekly Maintenance Digest – Enkipai Hill Hotel', time: now }
  ];
  sentReminders = [...entries, ...sentReminders].slice(0, 10);
  localStorage.setItem('enkipai_reminders', JSON.stringify(sentReminders));
  // Visual feedback
  alert('Sample reminder emails generated and logged.\\n\\nIn production these would be delivered via SMTP/SendGrid to:\\n• kibathi@enkipaihillhotel.co.ke\\n• info@enkipaihillhotel.co.ke');
  if (currentView === 'reminders') refresh();
}

function openEdit(id) {
  const item = EQUIPMENT.find(i => i.id === id);
  if (!item) return;
  document.getElementById('editId').value = id;
  document.getElementById('editName').textContent = item.name;
  document.getElementById('editLast').value = item.last && item.last.match(/^\d{4}-\d{2}-\d{2}/) ? item.last : '';
  document.getElementById('editNext').value = item.next && item.next.match(/^\d{4}-\d{2}-\d{2}/) ? item.next : '';
  document.getElementById('editRemarks').value = item.remarks || '';
  document.getElementById('editModal').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('editModal').classList.add('hidden');
}

document.getElementById('editForm').addEventListener('submit', e => {
  e.preventDefault();
  const id = document.getElementById('editId').value;
  const item = EQUIPMENT.find(i => i.id === id);
  if (item) {
    item.last = document.getElementById('editLast').value || item.last;
    item.next = document.getElementById('editNext').value || item.next;
    item.remarks = document.getElementById('editRemarks').value;
    saveData();
    closeModal();
    refresh();
  }
});

function exportCSV() {
  const headers = ['Department', 'Item Name', 'Qty', 'Power (kW)', 'Service Cycle', 'Last Serviced', 'Next Service', 'Status', 'Remarks'];
  const rows = EQUIPMENT.map(i => {
    const dept = DEPARTMENTS.find(d => d.id === i.dept)?.name || i.dept;
    const s = getStatus(i);
    return [dept, i.name, i.qty, i.power, i.cycle, i.last, i.next, s.label, `"${(i.remarks || '').replace(/"/g, '""')}"`].join(',');
  });
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `LMN_PPMS_Export_${TODAY.toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function showPricing() {
  document.getElementById('pricingModal').classList.remove('hidden');
}

// ========== INIT ==========

loadData();

// Dept list
document.getElementById('deptList').innerHTML = DEPARTMENTS.map(d => `
  <button onclick="filterDept('${d.id}')" class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800 hover:text-white transition">
    <span>${d.icon}</span>
    <span class="truncate">${d.name}</span>
  </button>
`).join('');

// Nav
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

// Search
document.getElementById('globalSearch').addEventListener('input', e => {
  searchQuery = e.target.value;
  if (currentView !== 'equipment') setView('equipment');
  else refresh();
});

// Role gate + restore property
(function boot() {
  const savedProp = localStorage.getItem('lmn_property');
  if (savedProp && PROPERTIES[savedProp]) currentProperty = PROPERTIES[savedProp];
  // Pre-fill and verify property field when login is shown
  setTimeout(() => {
    try { verifyProperty(); } catch (e) {}
  }, 50);

  if (currentRole && ROLE_PERMS[currentRole]) {
    document.getElementById('loginScreen')?.classList.add('hidden');
    applyRoleUI();
    refresh();
  } else {
    document.getElementById('loginScreen')?.classList.remove('hidden');
  }
})();

// PWA install — PC + mobile (YCS-style)
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredPrompt = e;
  if (!sessionStorage.getItem('lmn_install_dismissed')) {
    document.getElementById('installBanner')?.classList.remove('hidden');
  }
});

// Show install prompt after login even without beforeinstallprompt (iOS / already installed checks)
setTimeout(() => {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  if (!standalone && !sessionStorage.getItem('lmn_install_dismissed') && currentRole) {
    document.getElementById('installBanner')?.classList.remove('hidden');
  }
}, 4000);

document.getElementById('installBtn')?.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    document.getElementById('installBanner')?.classList.add('hidden');
  } else {
    showInstallHelp();
  }
});

document.getElementById('dismissInstall')?.addEventListener('click', () => {
  sessionStorage.setItem('lmn_install_dismissed', '1');
  document.getElementById('installBanner')?.classList.add('hidden');
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
