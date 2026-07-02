// js/app.js (módulo)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
  getFirestore,
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

/* ===========================
   CONFIG FIREBASE (reemplaza si querés)
   =========================== */
const firebaseConfig = {
  apiKey: "AIzaSyBF9Nu8YE5jCmfTMRBNcIxfLsypzU-Aylg",
  authDomain: "condimentos-fabri-234e1.firebaseapp.com",
  projectId: "condimentos-fabri-234e1",
  storageBucket: "condimentos-fabri-234e1.firebasestorage.app",
  messagingSenderId: "741748484499",
  appId: "1:741748484499:web:31b55f2ea032a816452066"
};

const COLLECTION = "boletas";
const DEFAULT_PAGE = 50;

/* ==========================================
   MAPEADO (quemado) VENDEDOR => MÓVIL
   Edita las claves según nombres en Firestore
   ========================================== */
const MOVIL_MAPPING = {
  "JOSE ALBERTO ROJAS SUAREZ": "MÓVIL 2",
  "JORGE MENDEZ MORA": "MÓVIL 3",
  "LUIS FELIPE ZAMORA CASTRO": "MÓVIL 4",
  "JUAN HERRERA CASTRO": "MÓVIL 5"
  // agrega más entradas según necesites
};

/* ===========================
   Inicialización
   =========================== */
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

let currentDocs = [];
let table = null;
let datePicker = null;
let searchDebounceTimer = null;

const $ = id => document.getElementById(id);
const fmtMoney = n => `₡${Number(n || 0).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* Convierte varios tipos de timestamp a Date */
function toDate(ts) {
  if (!ts) return null;
  if (ts.toDate) return ts.toDate();
  if (ts instanceof Date) return ts;
  return new Date(ts);
}

/* ===========================
   Normalización / Móvil utils
   =========================== */
function normalizeKey(s) {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function getMovilLabel(vendedor) {
  const key = normalizeKey(vendedor);
  if (MOVIL_MAPPING[key]) return MOVIL_MAPPING[key];

  // Si el nombre ya trae "MOVIL X" dentro, lo usamos
  const rx = /MOVIL[\s\-:_]*?(\d+)/i;
  const match = (vendedor || "").match(rx);
  if (match) return `MÓVIL ${match[1]}`;

  return "MÓVIL -";
}

function getMovilSortValue(label) {
  const m = (label || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : 9999;
}

/* ===========================
   TABLA PRINCIPAL (Tabulator)
   =========================== */
function initTable() {
  table = new Tabulator("#main-table", {
    layout: "fitColumns",
    movableColumns: false,
    height: "520px",
    placeholder: "No hay registros",
    columns: [
      { title: "ID", field: "idMovimiento", width: 120 },
      { title: "Fecha", field: "fechaForm", width: 140 },
      { title: "Cliente", field: "cliente", minWidth: 200 },
      { title: "Vendedor", field: "vendedor", width: 160 },
      { title: "Tipo", field: "tipo", width: 140 },
      { title: "Entregado", field: "entregado", hozAlign: "right", formatter: "money", formatterParams: { symbol: "₡", thousand: ".", decimal: "," } },
      { title: "Recibido", field: "recibido", hozAlign: "right", formatter: "money", formatterParams: { symbol: "₡", thousand: ".", decimal: "," } },
      { title: "Estado", field: "estado", width: 110, hozAlign: "center" }
    ]
  });
}

/* ===========================
   Lectura y procesado de docs
   =========================== */
function processDoc(doc) {
  const d = doc.data();
  const fecha = d.fechaTimestamp || d.fechaMillis || d.fecha || null;
  const fechaDate = toDate(fecha);
  return {
    idMovimiento: d.idMovimiento || doc.id,
    fechaRaw: fechaDate,
    fechaForm: fechaDate ? fechaDate.toLocaleDateString('es-CR') : "-",
    cliente: d.cliente?.razonComercial || d.razonSocial || d.nombre || "Cliente desconocido",
    vendedor: d.cliente?.recurso || d.recurso || d.vendedor || "Sin vendedor",
    tipo: d.tipoMovimiento || d.motivoMovimiento || "-",
    entregado: Number(d.montoEntregados || d.entregado || 0),
    recibido: Number(d.montoRecibidos || d.recibido || 0),
    estado: d.estadoProducto || (d.aprobado ? "Aprobado" : "-"),
    raw: d
  };
}

/* ===========================
   Carga de datos (consulta)
   =========================== */
async function loadData() {
  try {
    if ($("estado")) $("estado").innerText = "Sincronizando...";
    const selRange = datePicker && datePicker.selectedDates && datePicker.selectedDates.length === 2 ? datePicker.selectedDates : null;
    let snap;

    if (selRange) {
      const start = new Date(dayjs(selRange[0]).format('YYYY-MM-DD') + 'T00:00:00');
      const end = new Date(dayjs(selRange[1]).format('YYYY-MM-DD') + 'T23:59:59');
      const colRef = collection(db, COLLECTION);
      const q = query(colRef, where('fechaTimestamp', '>=', Timestamp.fromDate(start)), where('fechaTimestamp', '<=', Timestamp.fromDate(end)), orderBy('fechaTimestamp', 'desc'));
      snap = await getDocs(q);
    } else {
      const colRef = collection(db, COLLECTION);
      const q = query(colRef, orderBy('fechaTimestamp', 'desc'), limit(DEFAULT_PAGE));
      snap = await getDocs(q);
    }

    currentDocs = snap.docs.map(processDoc);
    populateDropdowns();
    renderAll();
    if ($("estado")) $("estado").innerText = "";
  } catch (err) {
    console.error("loadData error:", err);
    if ($("estado")) $("estado").innerText = "Error al cargar datos (revisa consola).";
  }
}

/* ===========================
   FILTROS
   =========================== */
function getFilters() {
  return {
    sync: $("filter-sync")?.checked || false,
    aprobadas: $("filter-aprobadas")?.checked || false,
    estado: $("filter-estado")?.value || "",
    tipo: $("filter-tipo")?.value || "",
    query: ($("global-search")?.value || "").trim().toLowerCase(),
    dateRange: datePicker && datePicker.selectedDates && datePicker.selectedDates.length === 2 ? [
      dayjs(datePicker.selectedDates[0]).format('YYYY-MM-DD'),
      dayjs(datePicker.selectedDates[1]).format('YYYY-MM-DD')
    ] : null
  };
}

function applyFilters(items, filters) {
  return (items || []).filter(i => {
    if (!i) return false;
    if (filters.sync && !i.raw?.sync) return false;
    if (filters.aprobadas) {
      const aprobado = i.raw?.aprobado === true || i.estado === "Aprobado";
      if (!aprobado) return false;
    }
    if (filters.estado && i.estado !== filters.estado) return false;
    if (filters.tipo && i.tipo !== filters.tipo) return false;
    if (filters.query) {
      const hay = `${i.idMovimiento} ${i.cliente} ${i.vendedor} ${i.tipo} ${i.estado}`.toLowerCase();
      if (!hay.includes(filters.query)) return false;
    }
    if (filters.dateRange) {
      const f = toDate(i.fechaRaw);
      if (!f) return false;
      const start = new Date(filters.dateRange[0] + 'T00:00:00');
      const end = new Date(filters.dateRange[1] + 'T23:59:59');
      if (!(f >= start && f <= end)) return false;
    }
    return true;
  });
}

/* ===========================
   Dropdowns
   =========================== */
function populateDropdowns() {
  const estados = new Set();
  const tipos = new Set();
  currentDocs.forEach(d => {
    if (d.estado) estados.add(d.estado);
    if (d.tipo) tipos.add(d.tipo);
  });

  const sE = $("filter-estado");
  const sT = $("filter-tipo");
  if (sE) {
    sE.innerHTML = `<option value="">Todos</option>`;
    [...estados].sort().forEach(e => sE.add(new Option(e, e)));
  }
  if (sT) {
    sT.innerHTML = `<option value="">Todos</option>`;
    [...tipos].sort().forEach(t => sT.add(new Option(t, t)));
  }
}

/* ===========================
   REPORT: SEMANAL (1-7,8-14,...)
   =========================== */
function renderContableWeekly(items, dateRange) {
  const container = $("reporte-contable");
  if (!container) { console.error("No existe contenedor #reporte-contable"); return; }

  try {
    // mes base desde el inicio del rango o mes actual
    let baseYear = new Date().getFullYear();
    let baseMonth = new Date().getMonth();
    if (dateRange && dateRange.length === 2) {
      const start = new Date(dateRange[0] + "T00:00:00");
      baseYear = start.getFullYear();
      baseMonth = start.getMonth();
    }
    const monthName = dayjs(new Date(baseYear, baseMonth, 1)).format('MMM').toUpperCase();

    const weeks = [
      { key: "SEM1", label: `SEM 1 (${monthName} 01-07)`, start: 1, end: 7 },
      { key: "SEM2", label: `SEM 2 (${monthName} 08-14)`, start: 8, end: 14 },
      { key: "SEM3", label: `SEM 3 (${monthName} 15-21)`, start: 15, end: 21 },
      { key: "SEM4", label: `SEM 4 (${monthName} 22-28)`, start: 22, end: 28 },
      { key: "SEM5", label: `SEM 5 (${monthName} 29-31)`, start: 29, end: 31 }
    ];

    const filteredByRange = dateRange && dateRange.length === 2 ? applyFilters(items, { dateRange }) : items;
    const validItems = (filteredByRange || []).filter(it => it && it.fechaRaw);
    const sellerNames = Array.from(new Set(validItems.map(i => i.vendedor || "Sin vendedor")));

    const sellersInfo = sellerNames.map(name => {
      const label = getMovilLabel(name);
      return { name, label, sort: getMovilSortValue(label) };
    }).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

    const grouped = {};
    sellersInfo.forEach(s => {
      grouped[s.name] = {};
      weeks.forEach(w => grouped[s.name][w.key] = 0);
    });

    validItems.forEach(it => {
      const d = toDate(it.fechaRaw);
      if (!d) return;
      const dom = d.getDate();
      const week = weeks.find(w => dom >= w.start && dom <= w.end);
      if (!week) return;
      const seller = it.vendedor || "Sin vendedor";
      if (!grouped[seller]) {
        grouped[seller] = {};
        weeks.forEach(w => grouped[seller][w.key] = 0);
      }
      const value = Number(it.recibido || 0);
      grouped[seller][week.key] += isNaN(value) ? 0 : value;
    });

    // construir tabla
    let html = `<table class="reporte-contable"><thead><tr><th>MOVIL #</th><th>NOMBRE DEL VENDEDOR</th>`;
    weeks.forEach(w => html += `<th>${w.label}</th>`);
    html += `<th>TOTAL MENSUAL</th></tr></thead><tbody>`;

    let grandTotal = 0;
    if (sellersInfo.length === 0) {
      html += `<tr><td colspan="${2 + weeks.length + 1}" class="text-center py-4">No hay datos para mostrar</td></tr>`;
    } else {
      sellersInfo.forEach((s, idx) => {
        let sellerTotal = 0;
        html += `<tr>`;
        html += `<td class="col-vendedor">${s.label}</td>`;
        html += `<td class="col-vendedor">${s.name}</td>`;
        weeks.forEach(w => {
          const sum = grouped[s.name] ? (grouped[s.name][w.key] || 0) : 0;
          sellerTotal += sum;
          html += `<td class="text-right">${sum.toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>`;
        });
        grandTotal += sellerTotal;
        html += `<td class="text-right fw-bold">₡${sellerTotal.toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>`;
        html += `</tr>`;
      });

      // fila total
      html += `<tr class="total-row"><td colspan="2">TOTAL SEMANAL (TODOS)</td>`;
      weeks.forEach(w => {
        const sumWeek = sellersInfo.reduce((acc, s) => acc + (grouped[s.name] ? (grouped[s.name][w.key] || 0) : 0), 0);
        html += `<td class="text-right">${sumWeek.toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>`;
      });
      html += `<td class="text-right total-final">₡${grandTotal.toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
    }

    html += `</tbody></table>`;
    container.innerHTML = html;
    if ($("badge-total")) $("badge-total").innerText = sellersInfo.length;
  } catch (err) {
    console.error("renderContableWeekly error:", err);
    $("reporte-contable").innerHTML = `<div class="alert alert-danger m-3">Error cargando reporte semanal. Revisa consola.</div>`;
  }
}

/* ===========================
   Helpers para reporte mensual
   =========================== */
function monthsBetween(startDate, endDate) {
  const months = [];
  const s = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
  const e = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
  let cur = new Date(s);
  while (cur <= e) {
    const y = cur.getFullYear();
    const m = cur.getMonth();
    const start = new Date(y, m, 1, 0, 0, 0, 0);
    const end = new Date(y, m + 1, 0, 23, 59, 59, 999);
    const label = dayjs(start).format('MMM YYYY').toUpperCase();
    months.push({ key: `${y}-${String(m + 1).padStart(2, '0')}`, year: y, month: m + 1, label, start, end });
    cur.setMonth(cur.getMonth() + 1);
  }
  return months;
}

/* ===========================
   REPORT: MENSUAL
   =========================== */
function renderContableMonthly(items, dateRange) {
  const container = $("reporte-contable");
  if (!container) { console.error("No existe contenedor #reporte-contable"); return; }

  try {
    let startDate, endDate;
    if (dateRange && dateRange.length === 2) {
      startDate = new Date(dateRange[0] + 'T00:00:00');
      endDate = new Date(dateRange[1] + 'T23:59:59');
    } else {
      const now = new Date();
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
      endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    }

    const months = monthsBetween(startDate, endDate);
    const filteredByRange = dateRange && dateRange.length === 2 ? applyFilters(items, { dateRange }) : items;
    const validItems = (filteredByRange || []).filter(it => it && it.fechaRaw);
    const sellerNames = Array.from(new Set(validItems.map(i => i.vendedor || "Sin vendedor")));

    const sellersInfo = sellerNames.map(name => {
      const label = getMovilLabel(name);
      return { name, label, sort: getMovilSortValue(label) };
    }).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

    const grouped = {};
    sellersInfo.forEach(s => {
      grouped[s.name] = {};
      months.forEach(m => grouped[s.name][m.key] = 0);
    });

    validItems.forEach(it => {
      const d = toDate(it.fechaRaw);
      if (!d) return;
      const monthObj = months.find(m => d >= m.start && d <= m.end);
      if (!monthObj) return;
      const seller = it.vendedor || "Sin vendedor";
      if (!grouped[seller]) {
        grouped[seller] = {};
        months.forEach(m => grouped[seller][m.key] = 0);
      }
      const value = Number(it.recibido || 0);
      grouped[seller][monthObj.key] += isNaN(value) ? 0 : value;
    });

    // construir tabla
    let html = `<table class="reporte-contable"><thead><tr><th>MOVIL #</th><th>NOMBRE DEL VENDEDOR</th>`;
    months.forEach(m => html += `<th>${m.label}</th>`);
    html += `<th>TOTAL</th></tr></thead><tbody>`;

    let grandTotal = 0;
    if (sellersInfo.length === 0) {
      html += `<tr><td colspan="${2 + months.length + 1}" class="text-center py-4">No hay datos para mostrar</td></tr>`;
    } else {
      sellersInfo.forEach(s => {
        let sellerTotal = 0;
        html += `<tr>`;
        html += `<td class="col-vendedor">${s.label}</td>`;
        html += `<td class="col-vendedor">${s.name}</td>`;
        months.forEach(m => {
          const v = grouped[s.name][m.key] || 0;
          sellerTotal += v;
          html += `<td class="text-right">${v.toLocaleString("es-CR", { minimumFractionDigits: 2 })}</td>`;
        });
        grandTotal += sellerTotal;
        html += `<td class="text-right fw-bold">${fmtMoney(sellerTotal)}</td>`;
        html += `</tr>`;
      });

      html += `<tr class="total-row"><td colspan="2">TOTAL MENSUAL (TODOS)</td>`;
      months.forEach(m => {
        const totalMonth = sellersInfo.reduce((acc, s) => acc + (grouped[s.name][m.key] || 0), 0);
        html += `<td class="text-right">${totalMonth.toLocaleString("es-CR", { minimumFractionDigits: 2 })}</td>`;
      });
      html += `<td class="text-right total-final">${fmtMoney(grandTotal)}</td></tr>`;
    }

    html += `</tbody></table>`;
    container.innerHTML = html;
    if ($("badge-total")) $("badge-total").innerText = sellersInfo.length;
  } catch (err) {
    console.error("renderContableMonthly error:", err);
    container.innerHTML = `<div class="alert alert-danger m-3">Error cargando reporte mensual. Revisa consola.</div>`;
  }
}

/* ===========================
   Render principal: decide weekly/monthly
   =========================== */
function renderAll() {
  try {
    const filters = getFilters();
    const filtered = applyFilters(currentDocs, filters);

    if (table) table.setData(filtered);

    const totE = filtered.reduce((s, x) => s + (Number(x.entregado) || 0), 0);
    const totR = filtered.reduce((s, x) => s + (Number(x.recibido) || 0), 0);

    if ($("total-entregado")) $("total-entregado").innerText = fmtMoney(totE);
    if ($("total-recibido")) $("total-recibido").innerText = fmtMoney(totR);

    const dif = totE - totR;
    const difEl = $("total-diferencia");
    if (difEl) {
      difEl.innerText = fmtMoney(dif);
      difEl.style.color = dif < 0 ? "#c62828" : "#0b57c5";
    }

    if ($("badge-total")) $("badge-total").innerText = filtered.length;

    const gran = $("report-granularity") ? $("report-granularity").value : "weekly";
    if (gran === "monthly") {
      $("reporte-titulo").innerText = "REPORTE — MENSUAL";
      renderContableMonthly(filtered, filters.dateRange);
    } else {
      $("reporte-titulo").innerText = "REPORTE — SEMANAL";
      renderContableWeekly(filtered, filters.dateRange);
    }
  } catch (err) {
    console.error("renderAll error:", err);
  }
}

/* ===========================
   Export a Excel
   =========================== */
function exportExcel() {
  const filters = getFilters();
  const data = applyFilters(currentDocs, filters).map(r => ({
    ID: r.idMovimiento,
    Fecha: r.fechaForm,
    Cliente: r.cliente,
    Vendedor: r.vendedor,
    Tipo: r.tipo,
    Entregado: r.entregado,
    Recibido: r.recibido,
    Estado: r.estado
  }));
  if (!data.length) { alert("No hay datos para exportar"); return; }
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Reporte");
  XLSX.writeFile(wb, `CondimentosFabri_${dayjs().format("YYYY-MM-DD")}.xlsx`);
}

/* ===========================
   UI binding
   =========================== */
function debounce(fn, wait = 300) {
  return (...args) => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => fn(...args), wait);
  };
}

function bindUi() {
  datePicker = flatpickr("#date-range", { mode: "range", dateFormat: "Y-m-d" });

  const inputSearch = $("global-search");
  if (inputSearch) inputSearch.addEventListener("input", debounce(renderAll, 300));

  const granEl = $("report-granularity");
  if (granEl) granEl.addEventListener("change", renderAll);

  if ($("btn-apply")) $("btn-apply").addEventListener("click", () => {
    // Al aplicar rango recargamos datos para traer todo dentro del rango desde Firestore
    loadData();
  });

  if ($("btn-reset")) $("btn-reset").addEventListener("click", () => {
    $("filter-sync").checked = false;
    $("filter-aprobadas") && ($("filter-aprobadas").checked = false);
    $("filter-estado").value = "";
    $("filter-tipo").value = "";
    if (datePicker) datePicker.clear();
    if ($("global-search")) $("global-search").value = "";
    renderAll();
  });

  if ($("btn-refresh")) $("btn-refresh").addEventListener("click", loadData);
  if ($("btn-export-excel")) $("btn-export-excel").addEventListener("click", exportExcel);

  if ($("btn-toggle-filters")) $("btn-toggle-filters").addEventListener("click", () => {
    const b = $("filters-bar");
    if (b) b.style.display = b.style.display === "none" ? "flex" : "none";
  });

  if ($("tab-general")) $("tab-general").addEventListener("click", () => {
    $("view-general").style.display = "block"; $("view-contable").style.display = "none";
    $("tab-general").classList.add("active"); $("tab-contable").classList.remove("active");
  });
  if ($("tab-contable")) $("tab-contable").addEventListener("click", () => {
    $("view-general").style.display = "none"; $("view-contable").style.display = "block";
    $("tab-contable").classList.add("active"); $("tab-general").classList.remove("active");
  });

  ["filter-sync","filter-aprobadas","filter-estado","filter-tipo"].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener("change", renderAll);
  });
}

/* ===========================
   Inicio
   =========================== */
document.addEventListener("DOMContentLoaded", () => {
  if ($("anio")) $("anio").innerText = new Date().getFullYear();
  initTable();
  bindUi();
  loadData();
});