import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  onSnapshot,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// Configuração do seu projeto Firebase
const firebaseConfig = {
  apiKey: "AIzaSyAHVs8rdMF9E2Q9Ar3RFN3UWGBE0f-Korc",
  authDomain: "controle-gastos-b7a19.firebaseapp.com",
  projectId: "controle-gastos-b7a19",
  storageBucket: "controle-gastos-b7a19.firebasestorage.app",
  messagingSenderId: "724752054694",
  appId: "1:724752054694:web:45d0d0e363d66fd0cc3767"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Habilita cache offline nativo no navegador/celular
enableIndexedDbPersistence(db).catch(() => {});

const BASE_TEMPLATE = {
  income: 2800,
  categories: [
    {
      key: "moradia",
      label: "Moradia e Contas Fixas",
      color: "#2563eb",
      items: [
        { id: "aluguel", label: "Aluguel / Prestação + Condomínio", planned: 950, actual: 0 },
        { id: "luz_agua_gas", label: "Luz, Água e Gás", planned: 200, actual: 412 },
        { id: "internet_cel", label: "Internet Residencial e Celular", planned: 120, actual: 108 }
      ]
    },
    {
      key: "alimentacao",
      label: "Alimentação",
      color: "#16a34a",
      items: [
        { id: "supermercado", label: "Supermercado e Feira", planned: 500, actual: 500 },
        { id: "fora_casa", label: "Lanches, Marmitas e Delivery", planned: 150, actual: 150 }
      ]
    },
    {
      key: "transporte",
      label: "Transporte",
      color: "#eab308",
      items: [
        { id: "transporte_publico", label: "Passagem / Combustível", planned: 220, actual: 97 },
        { id: "apps_transporte", label: "Uber / 99 esporádico", planned: 60, actual: 60 }
      ]
    },
    {
      key: "saude_pessoal",
      label: "Saúde e Cuidados Pessoais",
      color: "#dc2626",
      items: [
        { id: "farmacia_higiene", label: "Farmácia e Produtos de Higiene", planned: 100, actual: 100 },
        { id: "beleza_vestuario", label: "Cabelo, Barba e Roupas básicas", planned: 80, actual: 111 }
      ]
    },
    {
      key: "lazer_outros",
      label: "Lazer, Assinaturas e Cartão",
      color: "#9333ea",
      items: [
        { id: "streaming_lazer", label: "Streamings e Passeios", planned: 120, actual: 132 },
        { id: "parcelas_imprevistos", label: "Parcelas do Cartão / Imprevistos", planned: 150, actual: 150 }
      ]
    }
  ]
};

let currentUser = null;
let unsubscribeMonths = null;
let donutChart = null;
let barChart = null;

function getTodayYM() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function offsetYM(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatYMTitle(ym) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

function formatYMShort(ym) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(".", "");
}

function formatBRL(val) {
  return Number(val || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

const store = {
  activeMonth: getTodayYM(),
  months: {}
};

function getCurrentData() {
  if (!store.months[store.activeMonth]) {
    store.months[store.activeMonth] = structuredClone(BASE_TEMPLATE);
  }
  return store.months[store.activeMonth];
}

// Salva o mês alterado no Firestore
async function saveMonthToCloud(ym) {
  if (!currentUser) return;
  const statusEl = document.getElementById("syncStatus");
  if (statusEl) statusEl.textContent = "⏳ Salvando...";
  try {
    const ref = doc(db, "users", currentUser.uid, "months", ym);
    await setDoc(ref, store.months[ym]);
    if (statusEl) statusEl.textContent = "☁️ Sincronizado";
  } catch (err) {
    console.error("Erro ao salvar no Firestore:", err);
    if (statusEl) statusEl.textContent = "⚠️ Offline (salvo local)";
  }
}

function getMonthTotalSpent(monthData) {
  if (!monthData) return 0;
  return monthData.categories.reduce(
    (sum, cat) => sum + cat.items.reduce((s, i) => s + Number(i.actual || 0), 0),
    0
  );
}

// --- Ações ---
async function changeMonth(delta) {
  const targetYM = offsetYM(store.activeMonth, delta);

  if (!store.months[targetYM]) {
    const clone = structuredClone(getCurrentData());
    clone.categories.forEach(c => c.items.forEach(i => (i.actual = 0)));
    store.months[targetYM] = clone;
    store.activeMonth = targetYM;
    refreshAll();
    await saveMonthToCloud(targetYM);
    return;
  }

  store.activeMonth = targetYM;
  refreshAll();
}

function adjustValue(catIdx, itemIdx, delta) {
  const item = getCurrentData().categories[catIdx].items[itemIdx];
  item.actual = Math.max(0, Number(item.actual || 0) + delta);
  refreshAll();
  saveMonthToCloud(store.activeMonth);
}

function setExactValue(catIdx, itemIdx, val) {
  const item = getCurrentData().categories[catIdx].items[itemIdx];
  item.actual = Math.max(0, Number(val || 0));
  refreshAll();
  saveMonthToCloud(store.activeMonth);
}

function deleteItem(catIdx, itemIdx) {
  if (!confirm("Remover este lançamento?")) return;
  getCurrentData().categories[catIdx].items.splice(itemIdx, 1);
  refreshAll();
  saveMonthToCloud(store.activeMonth);
}

function addItem() {
  const catKey = document.getElementById("newCategory").value;
  const label = document.getElementById("newLabel").value.trim();
  const planned = Math.max(0, Number(document.getElementById("newPlanned").value || 0));
  const actual = Math.max(0, Number(document.getElementById("newActual").value || 0));

  if (!label) {
    alert("Digite uma descrição para o gasto.");
    return;
  }

  const cat = getCurrentData().categories.find(c => c.key === catKey);
  cat.items.push({ id: "custom_" + Date.now(), label, planned, actual });

  document.getElementById("newLabel").value = "";
  document.getElementById("newPlanned").value = "";
  document.getElementById("newActual").value = "";

  refreshAll();
  saveMonthToCloud(store.activeMonth);
  switchTab("gastos");
}

function resetCurrentMonth() {
  if (!confirm(`Restaurar os valores padrão apenas de ${formatYMTitle(store.activeMonth)}?`)) return;
  store.months[store.activeMonth] = structuredClone(BASE_TEMPLATE);
  refreshAll();
  saveMonthToCloud(store.activeMonth);
}

function exportAllCSV() {
  let csv = "Mes;Categoria;Descricao;Previsto;Realizado\n";
  Object.keys(store.months)
    .sort()
    .forEach(ym => {
      store.months[ym].categories.forEach(cat => {
        cat.items.forEach(item => {
          csv += `"${ym}";"${cat.label}";"${item.label}";${item.planned};${item.actual}\n`;
        });
      });
    });

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "historico_gastos_mensais.csv";
  a.click();
  URL.revokeObjectURL(url);
}

// --- Renderização ---
function updateHeader() {
  const data = getCurrentData();
  document.getElementById("currentMonthLabel").textContent = formatYMTitle(store.activeMonth);
  document.getElementById("newFormMonthLabel").textContent = formatYMTitle(store.activeMonth);
  document.getElementById("incomeInput").value = data.income;

  const totalActual = getMonthTotalSpent(data);
  const prevYM = offsetYM(store.activeMonth, -1);
  const prevData = store.months[prevYM];

  const deltaBadge = document.getElementById("monthDeltaBadge");
  if (prevData) {
    const prevTotal = getMonthTotalSpent(prevData);
    const diff = totalActual - prevTotal;
    const sign = diff > 0 ? "+" : "";
    deltaBadge.textContent = `vs. ${formatYMShort(prevYM)}: ${sign}${formatBRL(diff)}`;
    deltaBadge.className = `block text-[10px] font-medium ${diff <= 0 ? "text-emerald-400" : "text-amber-300"}`;
  } else {
    deltaBadge.textContent = "Sem mês anterior registrado";
    deltaBadge.className = "block text-[10px] text-slate-400";
  }

  const balance = data.income - totalActual;
  const pctUsed = data.income > 0 ? Math.min(100, (totalActual / data.income) * 100) : 100;
  const pctFree = data.income > 0 ? ((balance / data.income) * 100).toFixed(1) : 0;

  const balanceEl = document.getElementById("balanceDisplay");
  balanceEl.textContent = formatBRL(balance);
  balanceEl.className = `text-2xl font-bold mt-0.5 ${balance >= 0 ? "text-emerald-400" : "text-rose-400"}`;

  document.getElementById("totalSpentDisplay").textContent = formatBRL(totalActual);
  document.getElementById("savingsRateDisplay").textContent = balance >= 0 ? `${pctFree}% livre` : "Déficit";

  const bar = document.getElementById("overallProgress");
  bar.style.width = `${pctUsed}%`;
  bar.className = `h-2.5 rounded-full transition-all duration-300 ${
    pctUsed > 100 ? "bg-rose-500" : pctUsed > 85 ? "bg-amber-400" : "bg-emerald-400"
  }`;
}

function renderCategories() {
  const data = getCurrentData();
  const container = document.getElementById("categoriesContainer");
  container.innerHTML = "";

  data.categories.forEach((cat, catIdx) => {
    const catTotal = cat.items.reduce((acc, i) => acc + Number(i.actual || 0), 0);
    const catPlanned = cat.items.reduce((acc, i) => acc + Number(i.planned || 0), 0);

    const card = document.createElement("div");
    card.className = "bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden";

    const itemsHTML = cat.items
      .map((item, itemIdx) => {
        const over = item.planned > 0 && item.actual > item.planned;
        const pct = item.planned > 0 ? Math.min(100, (item.actual / item.planned) * 100) : item.actual > 0 ? 100 : 0;

        return `
          <div class="p-3.5 border-t border-slate-100">
            <div class="flex justify-between items-start gap-2 mb-2">
              <div>
                <p class="text-sm font-semibold text-slate-800 leading-tight">${item.label}</p>
                <p class="text-[11px] text-slate-400 mt-0.5">Previsto: ${formatBRL(item.planned)}</p>
              </div>
              <button data-action="delete" data-cat="${catIdx}" data-item="${itemIdx}" class="text-slate-300 hover:text-rose-500 text-xs px-1">✕</button>
            </div>

            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <button data-action="dec" data-cat="${catIdx}" data-item="${itemIdx}" class="w-8 h-8 rounded-lg bg-slate-100 active:bg-slate-200 font-bold text-slate-700">-10</button>
                <div class="flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2 h-8">
                  <span class="text-xs text-slate-400 mr-1">R$</span>
                  <input
                    type="number"
                    value="${item.actual}"
                    data-action="input"
                    data-cat="${catIdx}"
                    data-item="${itemIdx}"
                    class="w-16 text-sm font-bold text-slate-800 bg-transparent focus:outline-none"
                  />
                </div>
                <button data-action="inc" data-cat="${catIdx}" data-item="${itemIdx}" class="w-8 h-8 rounded-lg bg-slate-100 active:bg-slate-200 font-bold text-slate-700">+10</button>
              </div>
              <span class="text-xs font-bold ${over ? "text-rose-600" : "text-slate-500"}">
                ${over ? "Acima" : "OK"}
              </span>
            </div>

            <div class="w-full bg-slate-100 h-1.5 rounded-full mt-2.5 overflow-hidden">
              <div class="h-1.5 rounded-full ${over ? "bg-rose-500" : "bg-slate-700"}" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      })
      .join("");

    card.innerHTML = `
      <div class="p-3.5 flex items-center justify-between bg-slate-50/70">
        <div class="flex items-center gap-2.5">
          <span class="w-3 h-3 rounded-full" style="background:${cat.color}"></span>
          <div>
            <h3 class="text-sm font-bold text-slate-800">${cat.label}</h3>
            <p class="text-[11px] text-slate-400">Meta: ${formatBRL(catPlanned)}</p>
          </div>
        </div>
        <span class="text-sm font-bold text-slate-900">${formatBRL(catTotal)}</span>
      </div>
      <div>${itemsHTML}</div>
    `;

    container.appendChild(card);
  });
}

function renderSummary() {
  const currentData = getCurrentData();
  const sortedKeys = Object.keys(store.months).sort().slice(-6);

  const histLabels = sortedKeys.map(formatYMShort);
  const histIncome = sortedKeys.map(k => store.months[k].income);
  const histSpent = sortedKeys.map(k => getMonthTotalSpent(store.months[k]));

  const ctxHist = document.getElementById("historyChart").getContext("2d");
  if (barChart) barChart.destroy();
  barChart = new Chart(ctxHist, {
    type: "bar",
    data: {
      labels: histLabels,
      datasets: [
        { label: "Renda", data: histIncome, backgroundColor: "#cbd5e1", borderRadius: 6 },
        { label: "Gasto Total", data: histSpent, backgroundColor: "#0f172a", borderRadius: 6 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } } },
      scales: { y: { beginAtZero: true, ticks: { font: { size: 10 } } }, x: { ticks: { font: { size: 11 } } } }
    }
  });

  const prevYM = offsetYM(store.activeMonth, -1);
  const prevData = store.months[prevYM];
  const compEl = document.getElementById("comparisonTable");
  compEl.innerHTML = "";

  currentData.categories.forEach(cat => {
    const currSum = cat.items.reduce((a, b) => a + Number(b.actual || 0), 0);
    let prevSum = null;
    if (prevData) {
      const prevCat = prevData.categories.find(c => c.key === cat.key);
      prevSum = prevCat ? prevCat.items.reduce((a, b) => a + Number(b.actual || 0), 0) : 0;
    }

    let diffHTML = `<span class="text-slate-400">—</span>`;
    if (prevSum !== null) {
      const diff = currSum - prevSum;
      const color = diff < 0 ? "text-emerald-600" : diff > 0 ? "text-rose-600" : "text-slate-500";
      const sign = diff > 0 ? "+" : "";
      diffHTML = `<span class="font-bold ${color}">${sign}${formatBRL(diff)}</span>`;
    }

    const row = document.createElement("div");
    row.className = "flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0";
    row.innerHTML = `
      <div class="flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full" style="background:${cat.color}"></span>
        <span class="font-medium text-slate-700">${cat.label}</span>
      </div>
      <div class="text-right">
        <span class="font-bold text-slate-900 mr-2">${formatBRL(currSum)}</span>
        ${diffHTML}
      </div>
    `;
    compEl.appendChild(row);
  });

  const labels = currentData.categories.map(c => c.label);
  const data = currentData.categories.map(c => c.items.reduce((a, i) => a + Number(i.actual || 0), 0));
  const colors = currentData.categories.map(c => c.color);

  const ctxDonut = document.getElementById("expenseChart").getContext("2d");
  if (donutChart) donutChart.destroy();
  donutChart = new Chart(ctxDonut, {
    type: "doughnut",
    data: {
      labels,
      datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: "#ffffff" }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "65%",
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } } }
    }
  });

  const alertsEl = document.getElementById("alertsContainer");
  alertsEl.innerHTML = "";
  const moradiaTotal = currentData.categories[0].items.reduce((a, b) => a + b.actual, 0);
  const moradiaPct = currentData.income > 0 ? ((moradiaTotal / currentData.income) * 100).toFixed(1) : 0;
  const totalSpent = data.reduce((a, b) => a + b, 0);
  const freePct = currentData.income > 0 ? (((currentData.income - totalSpent) / currentData.income) * 100).toFixed(1) : 0;

  [
    { ok: moradiaPct <= 40, text: `Moradia + Contas representam ${moradiaPct}% da renda (limite sugerido: 40%).` },
    { ok: freePct >= 15, text: `Taxa de poupança atual de ${freePct}% (meta ideal: pelo menos 15%).` }
  ].forEach(ins => {
    const div = document.createElement("div");
    div.className = `p-3.5 rounded-xl border text-xs font-medium ${
      ins.ok ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-amber-50 border-amber-200 text-amber-900"
    }`;
    div.textContent = (ins.ok ? "✅ " : "⚠️ ") + ins.text;
    alertsEl.appendChild(div);
  });
}

function switchTab(tabName) {
  ["gastos", "resumo", "novo"].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle("hidden", t !== tabName);
    const navBtn = document.getElementById(`nav-${t}`);
    navBtn.className =
      t === tabName
        ? "nav-btn flex flex-col items-center justify-center text-slate-900 font-bold text-xs gap-1"
        : "nav-btn flex flex-col items-center justify-center text-slate-400 font-medium text-xs gap-1";
  });

  if (tabName === "resumo") renderSummary();
}

function refreshAll() {
  updateHeader();
  renderCategories();
  if (!document.getElementById("tab-resumo").classList.contains("hidden")) {
    renderSummary();
  }
}

// --- Autenticação & Listener em Tempo Real ---
onAuthStateChanged(auth, async user => {
  currentUser = user;
  const authScreen = document.getElementById("authScreen");
  const appShell = document.getElementById("appShell");

  if (!user) {
    if (unsubscribeMonths) unsubscribeMonths();
    store.months = {};
    authScreen.classList.remove("hidden");
    appShell.classList.add("hidden");
    return;
  }

  authScreen.classList.add("hidden");
  appShell.classList.remove("hidden");

  const monthsCol = collection(db, "users", user.uid, "months");
  unsubscribeMonths = onSnapshot(monthsCol, async snapshot => {
    if (snapshot.empty) {
      const ym = getTodayYM();
      store.activeMonth = ym;
      store.months[ym] = structuredClone(BASE_TEMPLATE);
      await saveMonthToCloud(ym);
      return;
    }

    snapshot.forEach(docSnap => {
      store.months[docSnap.id] = docSnap.data();
    });

    if (!store.months[store.activeMonth]) {
      const keys = Object.keys(store.months).sort();
      store.activeMonth = keys[keys.length - 1];
    }

    refreshAll();
  });
});

// --- Eventos de Interface ---
document.addEventListener("DOMContentLoaded", () => {
  const showAuthError = msg => {
    const el = document.getElementById("authError");
    el.textContent = msg;
    el.classList.remove("hidden");
  };

  document.getElementById("loginBtn").addEventListener("click", async () => {
    const email = document.getElementById("authEmail").value.trim();
    const pass = document.getElementById("authPassword").value;
    try {
      await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
      showAuthError("E-mail ou senha inválidos.");
    }
  });

  document.getElementById("registerBtn").addEventListener("click", async () => {
    const email = document.getElementById("authEmail").value.trim();
    const pass = document.getElementById("authPassword").value;
    try {
      await createUserWithEmailAndPassword(auth, email, pass);
    } catch (err) {
      showAuthError("Erro ao criar conta (verifique o e-mail e use mín. 6 caracteres).");
    }
  });

  document.getElementById("logoutBtn").addEventListener("click", () => signOut(auth));
  document.getElementById("prevMonthBtn").addEventListener("click", () => changeMonth(-1));
  document.getElementById("nextMonthBtn").addEventListener("click", () => changeMonth(1));
  document.getElementById("resetMonthBtn").addEventListener("click", resetCurrentMonth);
  document.getElementById("exportCsvBtn").addEventListener("click", exportAllCSV);
  document.getElementById("addItemBtn").addEventListener("click", addItem);

  document.getElementById("incomeInput").addEventListener("change", e => {
    getCurrentData().income = Math.max(0, Number(e.target.value || 0));
    refreshAll();
    saveMonthToCloud(store.activeMonth);
  });

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  const catContainer = document.getElementById("categoriesContainer");
  catContainer.addEventListener("click", e => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const catIdx = Number(btn.dataset.cat);
    const itemIdx = Number(btn.dataset.item);
    const action = btn.dataset.action;

    if (action === "dec") adjustValue(catIdx, itemIdx, -10);
    if (action === "inc") adjustValue(catIdx, itemIdx, 10);
    if (action === "delete") deleteItem(catIdx, itemIdx);
  });

  catContainer.addEventListener("change", e => {
    if (e.target.dataset.action === "input") {
      setExactValue(Number(e.target.dataset.cat), Number(e.target.dataset.item), e.target.value);
    }
  });
});