import "./style.css";
import { signInWithPopup, signOut, onAuthStateChanged } from "firebase/auth";
import { collection, addDoc, query, where, getDocs, updateDoc, deleteDoc, arrayUnion, doc, onSnapshot, writeBatch } from "firebase/firestore";
import { auth, provider, db } from "./firebase.js";

const ICON_EDIT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const ICON_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>`;
const ICON_PLUS = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
const ICON_CHECK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;
const ICON_SENT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>`;
const ICON_RECEIVED = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7 7 17"/><path d="M17 17H7V7"/></svg>`;

// Elementos UI principales
const loginSection = document.getElementById("login-section");
const userPanel = document.getElementById("user-panel");
const userName = document.getElementById("user-name");
const roomPanel = document.getElementById("room-panel");
const roomTitle = document.getElementById("room-title");
const roomCodeDisplay = document.getElementById("room-code-display");

// Elementos Kanban y Formulario
const kanbanBoard = document.getElementById("kanban-board");
const addItemBox = document.getElementById("add-item-box");
const formAddItem = document.getElementById("form-add-item");
const sliderVal = document.getElementById("item-valoracion");
const valDisplay = document.getElementById("val-display");
const sliderInt = document.getElementById("item-interes");
const intDisplay = document.getElementById("int-display");
const itemFormTitle = document.getElementById("item-form-title");
const btnSubmitItem = document.getElementById("btn-submit-item");
let editingItemId = null;

// Elementos de Ofertas
const btnNewTrade = document.getElementById("btn-new-trade");
const tradeBuilderBar = document.getElementById("trade-builder-bar");
const tradeStepText = document.getElementById("trade-step-text");
const btnTradeNext = document.getElementById("btn-trade-next");
const btnTradeCancel = document.getElementById("btn-trade-cancel");
const tradesList = document.getElementById("trades-list");

const myRoomsList = document.getElementById("my-rooms-list");
let unsubscribeMyRooms = null;

let currentRoomId = null;
let unsubscribeItems = null;
let unsubscribeTrades = null;
let allRoomItems = [];
let allRoomTrades = [];

// Estado del creador de ofertas / contraofertas
let tradeState = {
  active: false,
  step: 0, // 1: elegir mis items, 2: elegir usuario, 3: elegir sus items
  editingTradeId: null,
  mySelectedIds: new Set(),
  targetUid: null,
  targetName: null,
  targetSelectedIds: new Set()
};

// --- 1. AUTENTICACIÓN ---
onAuthStateChanged(auth, (user) => {
  if (user) {
    loginSection.classList.add("hidden");
    userPanel.classList.remove("hidden");
    roomPanel.classList.add("hidden");
    userName.textContent = `¡Hola, ${user.displayName}!`;
    startListeningToMyRooms(user.uid); // <-- AÑADIDO
  } else {
    if (unsubscribeMyRooms) unsubscribeMyRooms(); // <-- AÑADIDO
    cleanupRoom();
    loginSection.classList.remove("hidden");
    userPanel.classList.add("hidden");
    roomPanel.classList.add("hidden");
  }
});

document.getElementById("btn-login").addEventListener("click", () => signInWithPopup(auth, provider));
// document.getElementById("btn-logout").addEventListener("click", () => signOut(auth));

// --- 2. SALAS ---
function enterRoomUI(nombre, codigo, roomId) {
  currentRoomId = roomId;
  userPanel.classList.add("hidden");
  roomPanel.classList.remove("hidden");
  roomTitle.textContent = `Sala: ${nombre}`;
  roomCodeDisplay.textContent = codigo;
  startListeningToItems();
  startListeningToTrades();
}

function cleanupRoom() {
  if (unsubscribeItems) unsubscribeItems();
  if (unsubscribeTrades) unsubscribeTrades();
  cancelTradeMode();
  resetItemForm();
  currentRoomId = null;
}

document.getElementById("btn-create-room").addEventListener("click", async () => {
  const user = auth.currentUser;
  const roomName = prompt("Nombre de la sala:");
  if (!roomName) return;

  const roomCode = Math.random().toString(36).substring(2, 8).toUpperCase();
  const docRef = await addDoc(collection(db, "rooms"), {
    nombre: roomName,
    codigo_acceso: roomCode,
    creador_uid: user.uid,
    participantes: [user.uid]
  });
  enterRoomUI(roomName, roomCode, docRef.id);
});

document.getElementById("btn-join-room").addEventListener("click", async () => {
  const user = auth.currentUser;
  const codeToJoin = prompt("Código de la sala:");
  if (!codeToJoin) return;

  const q = query(collection(db, "rooms"), where("codigo_acceso", "==", codeToJoin.toUpperCase()));
  const snap = await getDocs(q);
  if (snap.empty) return alert("Sala no encontrada.");

  const roomDoc = snap.docs[0];
  await updateDoc(doc(db, "rooms", roomDoc.id), {
    participantes: arrayUnion(user.uid)
  });
  enterRoomUI(roomDoc.data().nombre, roomDoc.data().codigo_acceso, roomDoc.id);
});

document.getElementById("btn-leave-room").addEventListener("click", () => {
  cleanupRoom();
  roomPanel.classList.add("hidden");
  userPanel.classList.remove("hidden");
});

function startListeningToMyRooms(uid) {
  if (unsubscribeMyRooms) unsubscribeMyRooms();

  const q = query(collection(db, "rooms"), where("participantes", "array-contains", uid));
  unsubscribeMyRooms = onSnapshot(q, (snapshot) => {
    myRoomsList.innerHTML = "";

    if (snapshot.empty) {
      myRoomsList.innerHTML = `<p class="empty-state">Aún no estás en ninguna sala.</p>`;
      return;
    }

    snapshot.forEach((docSnap) => {
      const room = docSnap.data();
      const btn = document.createElement("button");
      btn.className = "room-list-item";
      btn.innerHTML = `<span>${room.nombre}</span><span class="room-code">${room.codigo_acceso}</span>`;
      btn.addEventListener("click", () => enterRoomUI(room.nombre, room.codigo_acceso, docSnap.id));
      myRoomsList.appendChild(btn);
    });
  });
}

// --- 3. FORMULARIO DE ITEMS Y SLIDERS ---
function resetItemForm() {
  editingItemId = null;
  formAddItem.reset();
  valDisplay.textContent = "5";
  intDisplay.textContent = "0 (Neutral)";
  itemFormTitle.textContent = "Nuevo producto para mi puesto";
  btnSubmitItem.textContent = "Guardar en mi puesto";
  addItemBox.classList.add("hidden");
}

function openEditItemForm(item) {
  editingItemId = item.id;
  document.getElementById("item-titulo").value = item.titulo;
  document.getElementById("item-marca").value = item.marca;
  document.getElementById("item-peso").value = item.peso;
  sliderVal.value = item.valoracion;
  valDisplay.textContent = item.valoracion;
  sliderInt.value = item.interes;
  intDisplay.textContent = formatInteres(item.interes);
  itemFormTitle.textContent = "Editar producto";
  btnSubmitItem.textContent = "Guardar cambios";
  addItemBox.classList.remove("hidden");
  addItemBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

document.getElementById("btn-toggle-add-item").addEventListener("click", () => {
  if (editingItemId || addItemBox.classList.contains("hidden")) {
    resetItemForm();
    addItemBox.classList.remove("hidden");
  } else {
    resetItemForm();
  }
});

document.getElementById("btn-cancel-add").addEventListener("click", resetItemForm);

formAddItem.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  if (!user || !currentRoomId) return;

  const itemData = {
    titulo: document.getElementById("item-titulo").value.trim(),
    marca: document.getElementById("item-marca").value.trim(),
    peso: document.getElementById("item-peso").value.trim(),
    valoracion: Number(sliderVal.value),
    interes: Number(sliderInt.value)
  };

  if (editingItemId) {
    await updateDoc(doc(db, "rooms", currentRoomId, "items", editingItemId), itemData);
  } else {
    await addDoc(collection(db, "rooms", currentRoomId, "items"), {
      ...itemData,
      propietario_uid: user.uid,
      propietario_nombre: user.displayName,
      estado: "disponible"
    });
  }

  resetItemForm();
});

function formatInteres(val) {
  const n = Number(val);
  if (n < 0) return `${n} · Vendo`;
  if (n > 0) return `+${n} · Compro`;
  return `0 · Neutral`;
}

sliderVal.addEventListener("input", () => valDisplay.textContent = sliderVal.value);
sliderInt.addEventListener("input", () => intDisplay.textContent = formatInteres(sliderInt.value));

formAddItem.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;

  await addDoc(collection(db, "rooms", currentRoomId, "items"), {
    titulo: document.getElementById("item-titulo").value,
    marca: document.getElementById("item-marca").value,
    peso: document.getElementById("item-peso").value,
    valoracion: Number(sliderVal.value),
    interes: Number(sliderInt.value),
    propietario_uid: user.uid,
    propietario_nombre: user.displayName,
    estado: "disponible"
  });

  formAddItem.reset();
  valDisplay.textContent = "5";
  intDisplay.textContent = "0 (Neutral)";
  addItemBox.classList.add("hidden");
});

// --- 4. KANBAN EN TIEMPO REAL ---
function startListeningToItems() {
  const itemsRef = collection(db, "rooms", currentRoomId, "items");
  unsubscribeItems = onSnapshot(itemsRef, (snapshot) => {
    allRoomItems = [];
    snapshot.forEach((docSnap) => allRoomItems.push({ id: docSnap.id, ...docSnap.data() }));
    renderKanban();
  });
}

function renderKanban() {
  const user = auth.currentUser;
  if (!user) return;
  kanbanBoard.innerHTML = "";

  const stands = {};
  stands[user.uid] = { nombre: user.displayName, rawName: user.displayName, items: [] };

  allRoomItems.forEach((item) => {
    if (!stands[item.propietario_uid]) {
      stands[item.propietario_uid] = { nombre: item.propietario_nombre, rawName: item.propietario_nombre, items: [] };
    }
    stands[item.propietario_uid].items.push(item);
  });

  const receivedByItem = {};
  const sentByUid = {};

  allRoomTrades
    .filter((t) => t.estado === "aceptada")
    .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
    .forEach((t) => {
      const moves = [
        { fromUid: t.emisor_uid, fromName: t.emisor_nombre, toName: t.receptor_nombre, items: t.items_ofrecidos },
        { fromUid: t.receptor_uid, fromName: t.receptor_nombre, toName: t.emisor_nombre, items: t.items_solicitados }
      ];
      moves.forEach(({ fromUid, fromName, toName, items }) => {
        if (!stands[fromUid]) stands[fromUid] = { nombre: fromName, rawName: fromName, items: [] };
        if (!sentByUid[fromUid]) sentByUid[fromUid] = new Map();
        items.forEach((ref) => {
          receivedByItem[ref.id] = fromName;
          sentByUid[fromUid].set(ref.id, { id: ref.id, titulo: ref.titulo, toName });
        });
      });
    });

  Object.entries(stands).forEach(([uid, stand]) => {
    const isMine = uid === user.uid;
    const colDiv = document.createElement("div");
    let colClasses = `kanban-column ${isMine ? "my-column" : ""}`;

    // Lógica visual según el paso del modo oferta
    let showPlusButtons = false;
    if (tradeState.active) {
      if (tradeState.step === 1) {
        colClasses += isMine ? " active-trade-col" : " dimmed";
        showPlusButtons = isMine;
      } else if (tradeState.step === 2) {
        colClasses += isMine ? " dimmed" : " selectable-col";
      } else if (tradeState.step === 3) {
        const isTarget = uid === tradeState.targetUid;
        colClasses += isTarget ? " active-trade-col" : " dimmed";
        showPlusButtons = isTarget;
      }
    }

    colDiv.className = colClasses;
    colDiv.dataset.uid = uid;
    colDiv.dataset.name = stand.rawName;

let cardsHTML = stand.items.map((item) => {
      const badgeClass = item.interes < 0 ? "badge-vendo" : item.interes > 0 ? "badge-compro" : "badge-neutral";
      const isSelected = isMine ? tradeState.mySelectedIds.has(item.id) : tradeState.targetSelectedIds.has(item.id);
      const receivedFrom = receivedByItem[item.id];
      const receivedBadgeHTML = receivedFrom
        ? `<div class="badge-received">${ICON_RECEIVED} De ${receivedFrom}</div>`
        : "";

      let headerActionsHTML = "";
      if (showPlusButtons) {
        headerActionsHTML = `<button class="btn-select-item" data-item-id="${item.id}" data-owner-uid="${uid}" aria-label="Seleccionar">${isSelected ? ICON_CHECK : ICON_PLUS}</button>`;
      } else if (isMine && !tradeState.active) {
        headerActionsHTML = `
          <div class="card-top-actions">
            <button class="btn-icon" data-action="edit-item" data-item-id="${item.id}" title="Editar" aria-label="Editar">${ICON_EDIT}</button>
            <button class="btn-icon btn-icon-danger" data-action="delete-item" data-item-id="${item.id}" title="Eliminar" aria-label="Eliminar">${ICON_TRASH}</button>
          </div>
        `;
      }

      return `
        <div class="item-card ${isSelected ? "selected-card" : ""} ${receivedFrom ? "received-card" : ""}" data-item-id="${item.id}">
          <div class="item-card-header">
            <h4>${item.titulo}</h4>
            ${headerActionsHTML}
          </div>
          ${receivedBadgeHTML}
          <div class="item-meta">${item.marca} · ${item.peso}</div>
          <div class="item-badges">
            <span class="badge-rating"><span>Val.</span> ${item.valoracion}/10</span>
            <span class="${badgeClass}">${formatInteres(item.interes)}</span>
          </div>
        </div>
      `;
    }).join("");

    const sentCardsHTML = Array.from((sentByUid[uid] || new Map()).values())
      .filter((ref) => !stand.items.some((i) => i.id === ref.id))
      .map((ref) => {
        const live = allRoomItems.find((i) => i.id === ref.id);
        return `
          <div class="item-card sent-card">
            <div class="item-card-header">
              <h4>${live ? live.titulo : ref.titulo}</h4>
              <span class="trade-dir-icon" title="Entregado a ${ref.toName}">${ICON_SENT}</span>
            </div>
            <div class="item-meta">Entregado a ${ref.toName}</div>
          </div>
        `;
      }).join("");

    const emptyHTML = (!cardsHTML && !sentCardsHTML)
      ? `<p class="empty-state">Sin productos todavía.</p>`
      : "";

    colDiv.innerHTML = `
      <h3>
        <span>${stand.nombre}</span>
        ${isMine ? '<span class="badge-you">Tú</span>' : ''}
      </h3>
      <div class="column-items">${cardsHTML}${sentCardsHTML}${emptyHTML}</div>
    `;
    kanbanBoard.appendChild(colDiv);
  });
}

// --- 5. FLUJO DE NUEVA OFERTA / CONTRAOFERTA ---
btnNewTrade.addEventListener("click", () => {
  tradeState = {
    active: true,
    step: 1,
    editingTradeId: null,
    mySelectedIds: new Set(),
    targetUid: null,
    targetName: null,
    targetSelectedIds: new Set()
  };
  updateTradeBuilderUI();
});

btnTradeCancel.addEventListener("click", cancelTradeMode);

function cancelTradeMode() {
  tradeState.active = false;
  tradeState.step = 0;
  tradeState.editingTradeId = null;
  tradeBuilderBar.classList.add("hidden");
  btnNewTrade.classList.remove("hidden");
  renderKanban();
}

function updateTradeBuilderUI() {
  btnNewTrade.classList.add("hidden");
  tradeBuilderBar.classList.remove("hidden");

  if (tradeState.step === 1) {
    const prefix = tradeState.editingTradeId ? "[Contraoferta] " : "";
    tradeStepText.textContent = `${prefix}Paso 1: Pulsa '+' en los items de TU puesto que ofreces (${tradeState.mySelectedIds.size} seleccionados).`;
    btnTradeNext.classList.remove("hidden");
    btnTradeNext.textContent = tradeState.targetUid ? `Siguiente: Revisar items de ${tradeState.targetName}` : "Siguiente: Elegir persona";
  } else if (tradeState.step === 2) {
    tradeStepText.textContent = "Paso 2: Haz clic en la columna de la persona con la que quieres tradear.";
    btnTradeNext.classList.add("hidden");
  } else if (tradeState.step === 3) {
    tradeStepText.textContent = `Paso 3: Pulsa '+' en los items que pides a ${tradeState.targetName} (${tradeState.targetSelectedIds.size} seleccionados).`;
    btnTradeNext.classList.remove("hidden");
    btnTradeNext.textContent = tradeState.editingTradeId ? "Enviar Contraoferta" : "Crear Oferta";
  }
  renderKanban();
}

// Delegación de clics en el Kanban (para botones + y selección de columna en Paso 2)
kanbanBoard.addEventListener("click", async (e) => {
  const itemActionBtn = e.target.closest("button[data-action]");
  if (itemActionBtn && !tradeState.active) {
    const itemId = itemActionBtn.dataset.itemId;
    const item = allRoomItems.find((i) => i.id === itemId);
    if (!item || item.propietario_uid !== auth.currentUser?.uid) return;

    if (itemActionBtn.dataset.action === "edit-item") {
      openEditItemForm(item);
    } else if (itemActionBtn.dataset.action === "delete-item") {
      const inPendingTrade = allRoomTrades.some((t) =>
        t.estado === "pendiente" && (
          t.items_ofrecidos.some((i) => i.id === itemId) ||
          t.items_solicitados.some((i) => i.id === itemId)
        )
      );
      const msg = inPendingTrade
        ? `"${item.titulo}" está en una oferta pendiente. ¿Eliminarlo igualmente? (Esa oferta fallará si alguien intenta aceptarla).`
        : `¿Seguro que quieres eliminar "${item.titulo}"?`;
      if (!confirm(msg)) return;

      await deleteDoc(doc(db, "rooms", currentRoomId, "items", itemId));
      if (editingItemId === itemId) resetItemForm();
    }
    return;
  }
  if (!tradeState.active) return;

  // Clic en botón + / ✓ de un item
  const btn = e.target.closest(".btn-select-item");
  if (btn) {
    const itemId = btn.dataset.itemId;
    const ownerUid = btn.dataset.ownerUid;
    const set = ownerUid === auth.currentUser.uid ? tradeState.mySelectedIds : tradeState.targetSelectedIds;
    if (set.has(itemId)) set.delete(itemId);
    else set.add(itemId);
    updateTradeBuilderUI();
    return;
  }

  // Clic en una columna en Paso 2 para elegir con quién tradear
  if (tradeState.step === 2) {
    const col = e.target.closest(".selectable-col");
    if (col) {
      tradeState.targetUid = col.dataset.uid;
      tradeState.targetName = col.dataset.name;
      tradeState.step = 3;
      updateTradeBuilderUI();
    }
  }
});

// Botón Siguiente / Crear Oferta
btnTradeNext.addEventListener("click", async () => {
  if (tradeState.step === 1) {
    if (tradeState.mySelectedIds.size === 0) return alert("Selecciona al menos 1 item tuyo para ofrecer.");
    // Si es contraoferta, ya sabemos quién es el destinatario, saltamos al paso 3
    tradeState.step = tradeState.targetUid ? 3 : 2;
    updateTradeBuilderUI();
  } else if (tradeState.step === 3) {
    if (tradeState.targetSelectedIds.size === 0) return alert("Selecciona al menos 1 item que quieras recibir.");
    await submitTrade();
  }
});

async function submitTrade() {
  const user = auth.currentUser;
  const ofrecidos = allRoomItems
    .filter((i) => tradeState.mySelectedIds.has(i.id))
    .map((i) => ({ id: i.id, titulo: i.titulo }));
  const solicitados = allRoomItems
    .filter((i) => tradeState.targetSelectedIds.has(i.id))
    .map((i) => ({ id: i.id, titulo: i.titulo }));

  const tradeData = {
    emisor_uid: user.uid,
    emisor_nombre: user.displayName,
    receptor_uid: tradeState.targetUid,
    receptor_nombre: tradeState.targetName,
    items_ofrecidos: ofrecidos,
    items_solicitados: solicitados,
    estado: "pendiente",
    es_contraoferta: Boolean(tradeState.editingTradeId),
    updatedAt: Date.now()
  };

  if (tradeState.editingTradeId) {
    await updateDoc(doc(db, "rooms", currentRoomId, "trades", tradeState.editingTradeId), tradeData);
  } else {
    await addDoc(collection(db, "rooms", currentRoomId, "trades"), tradeData);
  }
  cancelTradeMode();
}

// --- 6. LISTA DE OFERTAS ACTIVAS EN TIEMPO REAL ---
function startListeningToTrades() {
  const tradesRef = collection(db, "rooms", currentRoomId, "trades");
  const q = query(tradesRef, where("estado", "in", ["pendiente", "aceptada"]));

  unsubscribeTrades = onSnapshot(q, (snapshot) => {
    allRoomTrades = [];
    snapshot.forEach((docSnap) => allRoomTrades.push({ id: docSnap.id, ...docSnap.data() }));
    allRoomTrades.sort((a, b) =>
      a.estado === b.estado
        ? (b.updatedAt || 0) - (a.updatedAt || 0)
        : a.estado === "pendiente" ? -1 : 1
    );
    renderTrades();
    renderKanban();
  });
}

function renderTrades() {
  const user = auth.currentUser;
  if (allRoomTrades.length === 0) {
    tradesList.innerHTML = `<p class="empty-state">No hay ofertas activas en la sala.</p>`;
    return;
  }

tradesList.innerHTML = allRoomTrades.map((t) => {
    const isPending = t.estado === "pendiente";
    const isForMe = isPending && t.receptor_uid === user.uid;
    const ofrecidosTxt = t.items_ofrecidos.map((i) => `<strong>${i.titulo}</strong>`).join(", ");
    const solicitadosTxt = t.items_solicitados.map((i) => `<strong>${i.titulo}</strong>`).join(", ");
    const tag = t.es_contraoferta ? `<span class="badge-tag">Contraoferta</span>` : "";

    let actionsHTML = `<span class="badge-tag">Aceptada</span>`;
    if (isPending) {
      actionsHTML = isForMe ? `
        <div class="trade-actions">
          <button class="btn btn-primary btn-sm" data-action="accept" data-trade-id="${t.id}">Aceptar</button>
          <button class="btn btn-secondary btn-sm" data-action="counter" data-trade-id="${t.id}">Contraoferta</button>
          <button class="btn btn-danger-outline btn-sm" data-action="reject" data-trade-id="${t.id}">Rechazar</button>
        </div>
      ` : `<span class="trade-status">Esperando a ${t.receptor_nombre}</span>`;
    }

    return `
      <div class="trade-card ${isForMe ? "for-me" : ""} ${!isPending ? "is-accepted" : ""}">
        <div>
          <div class="trade-route">
            <strong>${t.emisor_nombre}</strong>
            <span class="trade-arrow">→</span>
            <strong>${t.receptor_nombre}</strong>
            ${tag}
          </div>
          <div class="trade-details">
            Ofrece: ${ofrecidosTxt}<br />
            Pide: ${solicitadosTxt}
          </div>
        </div>
        ${actionsHTML}
      </div>
    `;
  }).join("");
}

// Acciones de Aceptar, Rechazar y Contraoferta
tradesList.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;

  const action = btn.dataset.action;
  const trade = allRoomTrades.find((t) => t.id === btn.dataset.tradeId);
  if (!trade) return;

  if (action === "reject") {
    await updateDoc(doc(db, "rooms", currentRoomId, "trades", trade.id), { estado: "rechazada" });
  } else if (action === "accept") {
    // Intercambio atómico: cambiamos de dueño todos los items y marcamos la oferta como aceptada
    const batch = writeBatch(db);
    trade.items_ofrecidos.forEach((item) => {
      batch.update(doc(db, "rooms", currentRoomId, "items", item.id), {
        propietario_uid: trade.receptor_uid,
        propietario_nombre: trade.receptor_nombre
      });
    });
    trade.items_solicitados.forEach((item) => {
      batch.update(doc(db, "rooms", currentRoomId, "items", item.id), {
        propietario_uid: trade.emisor_uid,
        propietario_nombre: trade.emisor_nombre
      });
    });
    batch.update(doc(db, "rooms", currentRoomId, "trades", trade.id), {
      estado: "aceptada",
      updatedAt: Date.now()
    });
    await batch.commit();
  } else if (action === "counter") {
    // Invertimos los roles: lo que el otro pedía ahora es lo que yo ofrezco, y viceversa
    tradeState = {
      active: true,
      step: 1,
      editingTradeId: trade.id,
      mySelectedIds: new Set(trade.items_solicitados.map((i) => i.id)),
      targetUid: trade.emisor_uid,
      targetName: trade.emisor_nombre,
      targetSelectedIds: new Set(trade.items_ofrecidos.map((i) => i.id))
    };
    updateTradeBuilderUI();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});