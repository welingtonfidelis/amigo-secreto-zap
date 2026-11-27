// Amigo Secreto: site de uma página só, sem framework.
// Rotas: /  ·  /novo  ·  /o/<grupo> (organizador)  ·  /o/<grupo>/editar  ·  /p/<token> (participante)
// Todo texto que veio de alguém (nomes, desejos) entra por textContent, nunca como HTML.

const app = document.getElementById("app");
const ID = "[A-Za-z0-9_-]{24}";

/* ------------------------------------------------------------ utilidades */

function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "value") node.value = v;
    else if (k === "checked") node.checked = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

const mount = (...nodes) => app.replaceChildren(...nodes.flat());
const page = (...kids) => el("main", { class: "page" }, ...kids);
const centerPage = (...kids) => el("main", { class: "page center" }, ...kids);

let memory = {};
const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem("as." + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return key in memory ? memory[key] : fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem("as." + key, JSON.stringify(value));
    } catch {
      memory[key] = value;
    }
  },
};

/** marca deste navegador, para o aviso de "aberto em outro celular" */
function deviceId() {
  let id = store.get("device");
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{12,64}$/.test(id)) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    id = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    store.set("device", id);
  }
  return id;
}

async function api(path, body, { keepalive = false } = {}) {
  let res;
  try {
    res = await fetch("/api" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      keepalive,
    });
  } catch {
    throw Object.assign(new Error("Sem conexão com a internet. Confira e tente de novo."), {
      status: 0,
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.error || "Algo deu errado. Tente de novo."), {
      status: res.status,
      code: data.code,
    });
  }
  return data;
}

const dateFmt = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const fmtDate = (ymd) => dateFmt.format(new Date(ymd + "T12:00:00Z"));
function fmtWhen(iso) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${day} às ${time}`;
}
function fmtPhone(p) {
  if (!p) return "";
  if (p.startsWith("55") && (p.length === 12 || p.length === 13)) {
    const ddd = p.slice(2, 4);
    const n = p.slice(4);
    const cut = n.length === 9 ? 5 : 4;
    return `(${ddd}) ${n.slice(0, cut)}-${n.slice(cut)}`;
  }
  return "+" + p;
}

/* WhatsApp de celular brasileiro: DDD + 9 números = 11 dígitos, (99) 99999-9999.
   A mesma regra está em functions/src/regras.ts: mudar nos dois lados. */

/** só DDD + número; tira o +55 e o zero de quem colou da agenda */
function phoneDigitsBR(raw) {
  const s = String(raw || "");
  let d = s.replace(/\D/g, "").replace(/^0+/, "");
  const pasted = !s.includes("(");
  if (d.startsWith("55") && (s.trim().startsWith("+") || (pasted && d.length >= 12))) d = d.slice(2);
  return d.slice(0, 11);
}

/** (11) 98765-4321 enquanto digita; nunca põe pontuação no fim, para o apagar funcionar */
function maskPhone(d) {
  if (!d) return "";
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2);
  const n = d.slice(2);
  if (n.length <= 4) return `(${ddd}) ${n}`;
  const cut = n.length === 9 ? 5 : 4;
  return `(${ddd}) ${n.slice(0, cut)}-${n.slice(cut)}`;
}

/** null se tem os 11 números de um celular; senão "incompleto" */
const phoneProblem = (d) => (d.length === 11 ? null : "incompleto");

const PHONE_HINT = {
  incompleto: "Número incompleto. Coloque o DDD e os 9 números do celular: (11) 99999-9999.",
};

/** aplica a máscara no campo sem jogar o cursor para o fim */
function maskInput(input) {
  const caret = input.selectionStart ?? input.value.length;
  const digitsBefore = input.value.slice(0, caret).replace(/\D/g, "").length;
  const masked = maskPhone(phoneDigitsBR(input.value));
  input.value = masked;
  let pos = 0;
  for (let seen = 0; pos < masked.length && seen < digitsBefore; pos++) {
    if (/\d/.test(masked[pos])) seen++;
  }
  if (document.activeElement === input) input.setSelectionRange(pos, pos);
}

const siteUrl = (path) => location.origin + path;
const waLink = (phone, text) => `https://wa.me/${phone || ""}?text=${encodeURIComponent(text)}`;

function toast(message) {
  const t = el("div", { class: "toast", role: "status", text: message });
  document.body.append(t);
  setTimeout(() => t.classList.add("out"), 2800);
  setTimeout(() => t.remove(), 3300);
}

let modalEl = null;
function closeModal() {
  modalEl?.remove();
  modalEl = null;
}
/** pergunta sim/não com botões grandes; devolve true ou false */
function ask({ title, text, yes, no = "Voltar", danger = false }) {
  return new Promise((resolve) => {
    closeModal();
    const done = (value) => {
      closeModal();
      resolve(value);
    };
    modalEl = el(
      "div",
      { class: "modal-bg", onclick: (e) => e.target === modalEl && done(false) },
      el(
        "div",
        { class: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "modal-title" },
        el("h2", { id: "modal-title", text: title }),
        text && el("p", { text }),
        el(
          "div",
          { class: "stack" },
          el("button", { class: danger ? "btn btn-danger" : "btn", onclick: () => done(true), text: yes }),
          el("button", { class: "btn btn-sec", onclick: () => done(false), text: no }),
        ),
      ),
    );
    document.body.append(modalEl);
    modalEl.querySelector("button").focus();
  });
}

async function copy(text, message = "Copiado! Agora é só colar na conversa.") {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    window.prompt("Copie o texto abaixo:", text);
  }
}

/** compartilhar do celular; sem essa opção, copia. Devolve false se desistiu. */
async function shareOrCopy(text) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return true;
    } catch (e) {
      if (e.name === "AbortError") return false;
    }
  }
  await copy(text);
  return true;
}

async function busy(button, label, fn) {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.textContent = old;
  }
}

function remember(gid, name) {
  const list = store.get("meus", []).filter((g) => g.gid !== gid);
  list.unshift({ gid, name });
  store.set("meus", list.slice(0, 20));
}
function forget(gid) {
  store.set(
    "meus",
    store.get("meus", []).filter((g) => g.gid !== gid),
  );
}

/* ------------------------------------------------------------ rotas */

let renderSeq = 0;
/** a tela ainda é a mesma depois de um await? */
const current = () => {
  const id = ++renderSeq;
  return () => id === renderSeq;
};

function go(path, replace = false) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  render();
}

function render() {
  closeModal();
  window.scrollTo(0, 0);
  const path = location.pathname.replace(/\/+$/, "") || "/";
  let m;
  if (path === "/") return viewHome();
  if (path === "/novo") return viewForm({ mode: "create" });
  if ((m = path.match(new RegExp(`^/o/(${ID})/editar$`)))) return viewEdit(m[1]);
  if ((m = path.match(new RegExp(`^/o/(${ID})$`)))) return viewPanel(m[1]);
  if ((m = path.match(new RegExp(`^/p/(${ID})$`)))) return viewParticipant(m[1]);
  return viewMessage({
    emoji: "🤔",
    title: "Página não encontrada",
    text: "Confira se o link chegou inteiro na mensagem.",
  });
}

addEventListener("popstate", render);
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});
// voltou do WhatsApp para o painel: atualiza quem já abriu
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || modalEl) return;
  const m = location.pathname.match(new RegExp(`^/o/(${ID})$`));
  if (m) reloadPanel(m[1]).catch(() => {});
});

/* ------------------------------------------------------------ telas gerais */

const loading = () =>
  centerPage(el("div", { class: "spinner", "aria-hidden": "true" }), el("p", { class: "muted", text: "Carregando…" }));

function viewMessage({ emoji, title, text, retry = false }) {
  mount(
    centerPage(
      el("div", { class: "hero-gift", "aria-hidden": "true", text: emoji }),
      el("h1", { text: title }),
      text && el("p", { class: "lead", text }),
      el(
        "div",
        { class: "stack" },
        retry && el("button", { class: "btn btn-big", onclick: render, text: "Tentar de novo" }),
        el("a", { class: "btn btn-sec", href: "/", "data-link": true, text: "Ir para o início" }),
      ),
    ),
  );
}

const viewError = (e) =>
  viewMessage({
    emoji: e.status === 404 ? "🔍" : "😕",
    title: e.status === 404 ? "Não encontramos" : "Não deu certo",
    text: e.message,
    retry: e.status !== 404,
  });

/* ------------------------------------------------------------ início */

const step = (emoji, title, text) =>
  el(
    "li",
    {},
    el("span", { class: "step-emoji", "aria-hidden": "true", text: emoji }),
    el("div", {}, el("strong", { text: title }), el("p", { class: "muted", text })),
  );

function viewHome() {
  current();
  const mine = store.get("meus", []);
  mount(
    page(
      el(
        "header",
        { class: "hero" },
        el("div", { class: "hero-gift", "aria-hidden": "true", text: "🎁" }),
        el("h1", { text: "Amigo Secreto" }),
        el("p", {
          class: "lead",
          text: "Sorteio pelo WhatsApp, sem cadastro e sem senha. Cada pessoa recebe o próprio link e vê só quem tirou.",
        }),
      ),
      el("a", { class: "btn btn-big", href: "/novo", "data-link": true, text: "Criar um amigo secreto" }),
      el(
        "section",
        { class: "card" },
        el("h2", { text: "Como funciona" }),
        el(
          "ol",
          { class: "steps" },
          step("✍️", "Coloque os nomes", "e o WhatsApp de cada pessoa."),
          step("🎲", "Toque em sortear", "Ninguém fica sabendo os pares, nem você."),
          step("📲", "Mande o link de cada um", "O site abre o WhatsApp com a mensagem pronta."),
        ),
      ),
      mine.length > 0 &&
        el(
          "section",
          { class: "stack" },
          el("h2", { text: "Seus amigos secretos" }),
          mine.map((g) =>
            el(
              "a",
              { class: "card card-link", href: `/o/${g.gid}`, "data-link": true },
              el("strong", { text: g.name }),
              el("span", { class: "go", text: "Abrir ›" }),
            ),
          ),
        ),
      el("p", { class: "foot", text: "Os nomes e telefones são apagados sozinhos 30 dias depois da festa." }),
    ),
  );
}

/* ------------------------------------------------------------ criar e editar */

const field = (label, control, hint) =>
  el("label", { class: "field" }, el("span", { text: label }), hint && el("span", { class: "hint", text: hint }), control);

async function viewEdit(gid) {
  const alive = current();
  mount(loading());
  try {
    const data = await api("/admin/get", { groupId: gid });
    if (alive()) viewForm({ mode: "edit", gid, data, alive });
  } catch (e) {
    if (alive()) viewError(e);
  }
}

function viewForm({ mode, gid, data }) {
  if (mode === "create") current();
  const g = data?.group || {};
  const drawn = !!g.drawnAt;
  let seq = 0;
  const row = (p = {}) => ({
    key: ++seq,
    id: p.id || null,
    name: p.name || "",
    phone: p.phone ? fmtPhone(p.phone) : "",
    isOrganizer: !!p.isOrganizer,
  });
  const state = {
    name: g.name || "",
    eventDate: g.eventDate || "",
    budget: g.budget || "",
    message: g.message || "",
    people: data ? data.participants.map(row) : [row({ isOrganizer: true }), row(), row()],
  };

  const list = el("div", { class: "stack" });
  const errorBox = el("div", { class: "error", role: "alert", hidden: true });
  const participate = el("input", {
    type: "checkbox",
    checked: state.people.some((p) => p.isOrganizer),
    onchange: () => {
      if (participate.checked) state.people.unshift(row({ isOrganizer: true }));
      else state.people = state.people.filter((p) => !p.isOrganizer);
      drawList();
    },
  });

  function drawList() {
    let n = 0;
    list.replaceChildren(
      ...state.people.map((p) => {
        n += 1;
        const label = p.isOrganizer ? "Você" : `Pessoa ${n}`;
        const nameInput = el("input", {
          class: "input",
          placeholder: p.isOrganizer ? "Seu nome" : "Nome",
          value: p.name,
          maxlength: "40",
          autocomplete: "off",
          "aria-label": `Nome (${label})`,
          oninput: (e) => (p.name = e.target.value),
        });
        return el(
          "div",
          { class: "person" },
          el(
            "div",
            { class: "person-head" },
            el("span", { class: "person-label", text: label }),
            el("button", {
              type: "button",
              class: "btn-x",
              text: "Tirar",
              "aria-label": `Tirar ${p.name || label} da lista`,
              onclick: () => {
                if (p.isOrganizer) participate.checked = false;
                state.people = state.people.filter((x) => x !== p);
                drawList();
              },
            }),
          ),
          nameInput,
          phoneField(p, label),
        );
      }),
    );
  }

  /** campo do WhatsApp com máscara; o erro aparece ao sair do campo ou ao salvar */
  function phoneField(p, label) {
    const error = el("p", { class: "field-error", id: `erro-tel-${p.key}`, hidden: true });
    const input = el("input", {
      class: "input",
      type: "tel",
      inputmode: "tel",
      autocomplete: "off",
      placeholder: "WhatsApp: (11) 98765-4321",
      value: p.phone,
      "aria-label": `WhatsApp (${label})`,
      "aria-describedby": error.id,
      oninput: (e) => {
        maskInput(e.target);
        p.phone = e.target.value;
        if (p.showError) show();
      },
      onblur: () => {
        p.showError = p.phone.trim() !== "";
        show();
      },
    });
    function show() {
      const problem = p.showError && p.phone.trim() ? phoneProblem(phoneDigitsBR(p.phone)) : null;
      input.classList.toggle("bad", !!problem);
      input.setAttribute("aria-invalid", problem ? "true" : "false");
      error.textContent = problem ? PHONE_HINT[problem] : "";
      error.hidden = !problem;
    }
    show();
    return [input, error];
  }

  function addPerson(person = {}) {
    state.people.push(row(person));
    drawList();
    if (!person.name) list.lastElementChild?.querySelector("input")?.focus();
  }

  const canPick = "contacts" in navigator && typeof navigator.contacts?.select === "function";
  async function pickContacts() {
    try {
      const picked = await navigator.contacts.select(["name", "tel"], { multiple: true });
      for (const c of picked) {
        const name = (c.name && c.name[0]) || "";
        const phone = (c.tel && c.tel[0]) || "";
        const empty = state.people.find((p) => !p.isOrganizer && !p.name && !p.phone);
        const target = empty || row();
        target.name = name;
        target.phone = maskPhone(phoneDigitsBR(phone));
        target.showError = target.phone !== "";
        if (!empty) state.people.push(target);
      }
      drawList();
    } catch {
      /* desistiu */
    }
  }

  async function submit(button, confirmUndraw = false) {
    errorBox.hidden = true;
    const bad = state.people.filter(
      (p) => p.phone.trim() && phoneProblem(phoneDigitsBR(p.phone)),
    );
    if (bad.length > 0) {
      for (const p of bad) p.showError = true;
      drawList();
      const names = bad.map((p) => p.name.trim() || "uma pessoa");
      const who =
        names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
      errorBox.textContent = `Confira o WhatsApp de ${who}.`;
      errorBox.hidden = false;
      list.querySelector(".input.bad")?.focus();
      return;
    }
    const participants = state.people
      .filter((p) => p.name.trim() || p.phone.trim())
      .map(({ id, name, phone, isOrganizer }) => ({ id, name, phone, isOrganizer }));
    const body = {
      name: state.name,
      eventDate: state.eventDate,
      budget: state.budget,
      message: state.message,
      participants,
    };
    try {
      if (mode === "create") {
        const r = await busy(button, "Salvando…", () => api("/groups/create", body));
        remember(r.groupId, state.name.trim());
        go(`/o/${r.groupId}`, true);
      } else {
        const r = await busy(button, "Salvando…", () =>
          api("/admin/update", { ...body, groupId: gid, confirmUndraw }),
        );
        toast(r.undrawn ? "Sorteio desfeito. Sorteie de novo quando quiser." : "Mudanças salvas.");
        go(`/o/${gid}`, true);
      }
    } catch (e) {
      if (e.code === "needs-undraw") {
        const ok = await ask({
          title: "Isso desfaz o sorteio",
          text: "Você tirou ou incluiu alguém. O sorteio vai ser desfeito, e você vai precisar sortear e mandar os links de novo.",
          yes: "Salvar e desfazer o sorteio",
          danger: true,
        });
        if (ok) return submit(button, true);
        return;
      }
      errorBox.textContent = e.message;
      errorBox.hidden = false;
      errorBox.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  const saveButton = el("button", {
    type: "submit",
    class: "btn btn-big",
    text: mode === "create" ? "Salvar e continuar" : "Salvar mudanças",
  });

  drawList();
  mount(
    page(
      el("a", {
        class: "back",
        href: mode === "create" ? backFromParticipant() || "/" : `/o/${gid}`,
        "data-link": true,
        text: "‹ Voltar",
      }),
      el("h1", { text: mode === "create" ? "Novo amigo secreto" : "Editar amigo secreto" }),
      el(
        "form",
        {
          class: "stack",
          novalidate: true,
          onsubmit: (e) => {
            e.preventDefault();
            submit(saveButton);
          },
        },
        el(
          "section",
          { class: "card" },
          el("h2", { text: "A brincadeira" }),
          field(
            "Nome",
            el("input", {
              class: "input",
              value: state.name,
              maxlength: "60",
              placeholder: "Ex.: Natal da família Souza",
              oninput: (e) => (state.name = e.target.value),
            }),
          ),
          field(
            "Data da festa (se quiser)",
            el("input", {
              class: "input",
              type: "date",
              value: state.eventDate,
              oninput: (e) => (state.eventDate = e.target.value),
            }),
          ),
          field(
            "Valor do presente (se quiser)",
            el("input", {
              class: "input",
              value: state.budget,
              maxlength: "30",
              placeholder: "Ex.: até R$ 50",
              oninput: (e) => (state.budget = e.target.value),
            }),
          ),
          field(
            "Recado para todos (se quiser)",
            el("textarea", {
              class: "input",
              value: state.message,
              maxlength: "300",
              placeholder: "Ex.: A troca é no almoço do dia 25, na casa da vó.",
              oninput: (e) => (state.message = e.target.value),
            }),
          ),
        ),
        el(
          "section",
          { class: "card" },
          el("h2", { text: "Quem participa" }),
          el(
            "label",
            { class: "check" },
            participate,
            el("span", {}, "Eu também vou participar", el("span", { class: "hint", text: " (você também não fica sabendo de ninguém)" })),
          ),
          el("p", {
            class: "hint",
            text: "Com o WhatsApp, o site abre a conversa da pessoa com o link pronto. Sem ele, você copia o link e entrega de outro jeito.",
          }),
          drawn &&
            el("p", {
              class: "warn",
              text: "O sorteio já foi feito. Corrigir nome ou telefone não muda nada. Tirar ou incluir alguém desfaz o sorteio.",
            }),
          list,
          el("button", { type: "button", class: "btn btn-sec", onclick: () => addPerson(), text: "+ Adicionar pessoa" }),
          canPick && el("button", { type: "button", class: "btn btn-sec", onclick: pickContacts, text: "📇 Escolher dos contatos" }),
        ),
        errorBox,
        saveButton,
      ),
    ),
  );
}

/* ------------------------------------------------------------ painel do organizador */

async function viewPanel(gid) {
  const alive = current();
  mount(loading());
  try {
    const data = await api("/admin/get", { groupId: gid });
    if (!alive()) return;
    remember(gid, data.group.name);
    drawPanel(gid, data);
  } catch (e) {
    if (!alive()) return;
    if (e.status === 404) forget(gid);
    viewError(e);
  }
}

async function reloadPanel(gid) {
  const data = await api("/admin/get", { groupId: gid });
  if (location.pathname === `/o/${gid}` && !modalEl) drawPanel(gid, data);
}

function inviteText(g, p, drawn) {
  const link = siteUrl(`/p/${p.token}`);
  return drawn
    ? `Oi, ${p.name}! 🎁\nO sorteio do amigo secreto *${g.name}* foi feito!\n\nToque no link para ver quem você tirou. Ele é só seu, não mande para ninguém:\n${link}`
    : `Oi, ${p.name}! 🎁\nVocê está no amigo secreto *${g.name}*.\n\nEste link é só seu. Por ele você conta o que gostaria de ganhar e, depois do sorteio, vê quem tirou:\n${link}`;
}

function groupText(g, drawn) {
  const lines = [`🎁 Amigo secreto *${g.name}*`, ""];
  lines.push(
    drawn
      ? "O sorteio foi feito! Cada pessoa recebeu um link no privado. Abra o seu para ver quem você tirou. 🤫"
      : "Cada pessoa vai receber um link no privado. Abra o seu para contar o que gostaria de ganhar.",
  );
  if (g.eventDate || g.budget) lines.push("");
  if (g.eventDate) lines.push(`📅 ${fmtDate(g.eventDate)}`);
  if (g.budget) lines.push(`💰 Valor: ${g.budget}`);
  return lines.join("\n");
}

const wasSent = (p) => !p.isOrganizer && !!(p.sentAt || p.openedAt);

function personStatus(p, drawn, drawnAt) {
  const lines = [];
  if (drawn && p.seenAt) lines.push(["ok", "✅ Já viu quem tirou"]);
  else if (p.openedAt && drawn) lines.push(["", "👀 Abriu antes do sorteio, ainda não viu quem tirou"]);
  else if (p.openedAt) lines.push(["ok", "👀 Já abriu o link"]);
  else if (p.sentAt) {
    const early = drawn && new Date(p.sentAt) < new Date(drawnAt);
    lines.push(["ok", `📨 Link enviado em ${fmtWhen(p.sentAt)}${early ? ", antes do sorteio" : ""}`]);
  } else if (!p.isOrganizer) lines.push(["", "✉️ Link ainda não enviado"]);
  if (p.deviceCount > 1) lines.push(["alert", `⚠️ Aberto em ${p.deviceCount} celulares ou navegadores`]);
  if (p.hasWishes) lines.push(["", "🎁 Contou o que gostaria de ganhar"]);
  return lines.map(([cls, text]) => el("p", { class: `status ${cls}`, text }));
}

function drawPanel(gid, data) {
  const g = data.group;
  const people = data.participants;
  const drawn = !!g.drawnAt;
  const byId = Object.fromEntries(people.map((p) => [p.id, p]));
  const seen = people.filter((p) => p.seenAt).length;
  const adminUrl = siteUrl(`/o/${gid}`);

  const markSent = (p) => {
    api("/admin/sent", { groupId: gid, participantId: p.id }, { keepalive: true }).catch(() => {});
    p.sentAt = new Date().toISOString();
    // redesenha depois do clique, para o link do WhatsApp abrir antes
    setTimeout(() => {
      if (location.pathname === `/o/${gid}` && !modalEl) drawPanel(gid, data);
    }, 400);
  };
  const sentCount = people.filter(wasSent).length;
  const toSend = people.filter((p) => !p.isOrganizer).length;

  const keyCard =
    !store.get("key." + gid) &&
    el(
      "section",
      { class: "card", style: "border-color: var(--gold)" },
      el("h2", { text: "🔑 Guarde o link deste painel" }),
      el("p", { text: "É por ele que você volta aqui para sortear e mandar os links. Não mande para mais ninguém." }),
      el("a", {
        class: "btn btn-wa",
        href: waLink(
          "",
          `🔑 Meu painel do amigo secreto *${g.name}* (não mandar para ninguém):\n${adminUrl}`,
        ),
        target: "_blank",
        rel: "noopener noreferrer",
        text: "Mandar para mim no WhatsApp",
      }),
      el("button", { class: "btn btn-sec", onclick: () => copy(adminUrl, "Link do painel copiado."), text: "Copiar o link" }),
      el("button", {
        class: "btn-link",
        onclick: () => {
          store.set("key." + gid, true);
          drawPanel(gid, data);
        },
        text: "Já guardei, pode esconder",
      }),
    );

  async function doDraw(button) {
    const ok = drawn
      ? await ask({
          title: "Refazer o sorteio?",
          text: "Todo mundo vai tirar outra pessoa. Quem já viu vai precisar abrir o link de novo. Avise no grupo depois.",
          yes: "Sim, refazer",
          danger: true,
        })
      : await ask({
          title: `Sortear entre ${people.length} pessoas?`,
          text: "Ninguém fica sabendo os pares, nem você. Se precisar, dá para refazer depois.",
          yes: "🎲 Sortear",
        });
    if (!ok) return;
    try {
      await busy(button, "Sorteando…", () => api("/admin/draw", { groupId: gid }));
      toast("🎉 Sorteio feito!");
      await reloadPanel(gid);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      ask({ title: "Não deu para sortear", text: e.message, yes: "Entendi", no: "Fechar" });
    }
  }

  const drawCard = drawn
    ? el(
        "section",
        { class: "card" },
        el("p", { class: "ok-box", text: `✅ Sorteio feito em ${fmtWhen(g.drawnAt)}` }),
        el("p", { text: "Agora mande para cada pessoa o link dela. 👇" }),
        el("p", { class: "status", text: `${seen} de ${people.length} já viram quem tiraram` }),
        el("div", { class: "progress", "aria-hidden": "true" }, el("span", { style: `width:${(seen / people.length) * 100}%` })),
      )
    : el(
        "section",
        { class: "card" },
        el("h2", { text: "Tudo certo com os nomes?" }),
        el("p", { text: "Quando tocar em sortear, cada pessoa tira outra. Ninguém fica sabendo os pares, nem você." }),
        el("button", { class: "btn btn-big", onclick: (e) => doDraw(e.currentTarget), text: "🎲 Sortear agora" }),
        el("p", {
          class: "hint",
          text: "Se quiser, mande os links antes de sortear: cada um já conta o que gostaria de ganhar, e depois vê quem tirou pelo mesmo link.",
        }),
      );

  const personCard = (p) => {
    const text = inviteText(g, p, drawn);
    let main;
    if (p.isOrganizer) {
      main = el("a", {
        class: "btn btn-sm",
        href: `/p/${p.token}`,
        "data-link": true,
        text: drawn ? "Ver quem eu tirei" : "Abrir o meu link",
      });
    } else if (p.phone) {
      main = el("a", {
        class: p.sentAt ? "btn btn-sm btn-wa-sec" : "btn btn-sm btn-wa",
        href: waLink(p.phone, text),
        target: "_blank",
        rel: "noopener noreferrer",
        onclick: () => markSent(p),
        text: p.sentAt ? "Enviar de novo" : "Enviar no WhatsApp",
      });
    } else {
      main = el("button", {
        class: "btn btn-sm btn-sec",
        onclick: async () => {
          if (await shareOrCopy(text)) markSent(p);
        },
        text: p.sentAt ? "Compartilhar de novo" : "Compartilhar o link",
      });
    }
    return el(
      "article",
      { class: wasSent(p) ? "card sent" : "card" },
      el(
        "div",
        {},
        el("p", { class: "p-name" }, p.name, p.isOrganizer && el("span", { class: "badge", text: "você" })),
        el("p", { class: "status", text: p.phone ? fmtPhone(p.phone) : "sem WhatsApp" }),
      ),
      personStatus(p, drawn, g.drawnAt),
      el(
        "div",
        { class: "row-actions" },
        main,
        !p.isOrganizer &&
          el("button", {
            class: "btn-link",
            onclick: async () => {
              await copy(siteUrl(`/p/${p.token}`), "Link copiado.");
              markSent(p);
            },
            text: "Copiar só o link",
          }),
      ),
    );
  };

  // quem não pode tirar quem
  const pairs = g.exclusions.map(([a, b]) => [a, b]);
  async function saveRules(next, confirmUndraw = false) {
    try {
      const r = await api("/admin/exclusions", { groupId: gid, pairs: next, confirmUndraw });
      toast(r.undrawn ? "Regra salva. O sorteio foi desfeito: sorteie de novo." : "Regra salva.");
      await reloadPanel(gid);
    } catch (e) {
      if (e.code === "needs-undraw") {
        const ok = await ask({
          title: "Isso desfaz o sorteio",
          text: "Mudar quem não pode tirar quem desfaz o sorteio. Depois é só sortear e mandar os links de novo.",
          yes: "Mudar e desfazer o sorteio",
          danger: true,
        });
        if (ok) return saveRules(next, true);
        return;
      }
      ask({ title: "Não deu para salvar", text: e.message, yes: "Entendi", no: "Fechar" });
    }
  }
  const options = () => [
    el("option", { value: "", text: "Escolha…" }),
    ...people.map((p) => el("option", { value: p.id, text: p.name })),
  ];
  const selA = el("select", { class: "input", "aria-label": "Primeira pessoa" }, options());
  const selB = el("select", { class: "input", "aria-label": "Segunda pessoa" }, options());
  const rulesCard = el(
    "details",
    { class: "card", open: pairs.length > 0 },
    el("summary", {}, el("h2", { text: "Quem não pode tirar quem" })),
    el("p", { class: "hint", text: "Para casais, ou pais e filhos pequenos, não se tirarem. Vale para os dois lados." }),
    pairs.length > 0 &&
      el(
        "ul",
        { class: "pairs" },
        pairs.map(([a, b]) =>
          el(
            "li",
            { class: "pair" },
            el("span", { text: `${byId[a]?.name ?? "?"} e ${byId[b]?.name ?? "?"}` }),
            el("button", {
              class: "btn-x",
              text: "Tirar",
              onclick: () => saveRules(pairs.filter(([x, y]) => !(x === a && y === b))),
            }),
          ),
        ),
      ),
    el("div", { class: "pair-add" }, selA, el("span", { class: "and", text: "e" }), selB),
    el("button", {
      class: "btn btn-sec btn-sm",
      text: "Adicionar regra",
      onclick: () => {
        if (!selA.value || !selB.value || selA.value === selB.value) {
          toast("Escolha duas pessoas diferentes.");
          return;
        }
        saveRules([...pairs, [selA.value, selB.value]]);
      },
    }),
  );

  async function deleteAll() {
    const ok = await ask({
      title: "Apagar este amigo secreto?",
      text: "Some tudo: nomes, sorteio e links. Quem tentar abrir o link vai ver que ele não vale mais. Não tem como desfazer.",
      yes: "Apagar tudo",
      danger: true,
    });
    if (!ok) return;
    try {
      await api("/admin/delete", { groupId: gid });
      forget(gid);
      toast("Amigo secreto apagado.");
      go("/", true);
    } catch (e) {
      ask({ title: "Não deu para apagar", text: e.message, yes: "Entendi", no: "Fechar" });
    }
  }

  mount(
    page(
      el("a", { class: "back", href: "/", "data-link": true, text: "‹ Início" }),
      el(
        "header",
        { class: "stack", style: "gap: 6px" },
        el("p", { class: "eyebrow", text: "Painel do organizador" }),
        el("h1", { text: g.name }),
        (g.eventDate || g.budget) &&
          el(
            "div",
            { class: "meta" },
            g.eventDate && el("span", { text: `📅 ${fmtDate(g.eventDate)}` }),
            g.budget && el("span", { text: `💰 ${g.budget}` }),
          ),
        g.message && el("p", { class: "quote", text: g.message }),
        el("a", {
          class: "btn-link",
          href: `/o/${gid}/editar`,
          "data-link": true,
          text: "✏️ Editar nomes e informações",
          style: "align-self: flex-start",
        }),
      ),
      keyCard,
      drawCard,
      el(
        "div",
        { class: "stack", style: "gap: 2px" },
        el("h2", { text: `Participantes (${people.length})` }),
        toSend > 0 &&
          el("p", {
            class: sentCount === toSend ? "status ok" : "status",
            text:
              sentCount === toSend
                ? "✅ Todos os links foram enviados"
                : `📨 ${sentCount} de ${toSend} links enviados`,
          }),
      ),
      people.map(personCard),
      el("a", {
        class: "btn btn-sec",
        href: waLink("", groupText(g, drawn)),
        target: "_blank",
        rel: "noopener noreferrer",
        text: "📣 Avisar no grupo do WhatsApp",
      }),
      rulesCard,
      el(
        "section",
        { class: "stack", style: "margin-top: 12px" },
        drawn && el("button", { class: "btn btn-quiet", onclick: (e) => doDraw(e.currentTarget), text: "🔄 Refazer o sorteio" }),
        el("button", { class: "btn btn-quiet", onclick: deleteAll, text: "🗑️ Apagar este amigo secreto" }),
      ),
    ),
  );
}

/* ------------------------------------------------------------ participante */

async function viewParticipant(token) {
  const alive = current();
  mount(loading());
  let info;
  try {
    info = await api("/me", { token });
  } catch (e) {
    if (alive()) viewError(e);
    return;
  }
  if (!alive()) return;
  if (store.get("ok." + token)) return confirmMe(token, alive);

  mount(
    centerPage(
      el("p", { class: "eyebrow", text: "Amigo secreto" }),
      el("h1", { text: info.group.name }),
      el(
        "div",
        { class: "card who" },
        el("p", { class: "muted", text: "Este link é de" }),
        el("p", { class: "who-name", text: info.me.name }),
        el("p", { class: "who-q", text: "É você?" }),
      ),
      el(
        "div",
        { class: "stack" },
        el("button", { class: "btn btn-big", onclick: () => confirmMe(token, alive), text: "Sim, sou eu" }),
        el("button", {
          class: "btn btn-sec btn-big",
          text: "Não sou eu",
          onclick: () =>
            viewMessage({
              emoji: "🙂",
              title: "Tudo bem!",
              text: `Este link é só de ${info.me.name}. Se ele chegou para você por engano, avise quem organizou. Não precisa fazer mais nada.`,
            }),
        }),
      ),
    ),
  );
}

async function confirmMe(token, alive) {
  mount(loading());
  let r;
  try {
    r = await api("/me", { token, confirm: true, deviceId: deviceId() });
  } catch (e) {
    if (alive()) viewError(e);
    return;
  }
  if (!alive()) return;
  store.set("ok." + token, true);
  if (r.drawn && r.giftee) showGift(token, r);
  else showWaiting(token, r);
}

const otherDeviceWarning = (r) =>
  r.otherDeviceAt &&
  el("p", {
    class: "warn",
    text: `⚠️ Este link também foi aberto em outro celular ou navegador (${fmtWhen(r.otherDeviceAt)}). Se não foi você, avise quem organizou.`,
  });

function eventCard(group) {
  if (!group.eventDate && !group.budget && !group.message) return null;
  return el(
    "section",
    { class: "card" },
    el("h2", { text: "Sobre a festa" }),
    group.eventDate && el("p", { text: `📅 ${fmtDate(group.eventDate)}` }),
    group.budget && el("p", { text: `💰 Valor do presente: ${group.budget}` }),
    group.message && el("p", { class: "quote", text: group.message }),
  );
}

function wishList(w) {
  const items = [
    ["Gosta de", w.likes],
    ["Não gosta de", w.dislikes],
    ["Tamanhos", w.sizes],
  ].filter(([, v]) => v);
  return el("dl", { class: "wish-list" }, items.map(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]));
}

function myWishesForm(token, me) {
  const w = me.wishes || {};
  const box = (label, key, placeholder) =>
    field(
      label,
      el("textarea", {
        class: "input",
        value: w[key] || "",
        maxlength: "300",
        placeholder,
        oninput: (e) => (w[key] = e.target.value),
      }),
    );
  const saveButton = el("button", { type: "submit", class: "btn", text: "Salvar" });
  return el(
    "form",
    {
      class: "card",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await busy(saveButton, "Salvando…", () => api("/me/wishes", { token, wishes: w }));
          toast("Pronto! Quem tirou você vai ver isso.");
        } catch (err) {
          ask({ title: "Não deu para salvar", text: err.message, yes: "Entendi", no: "Fechar" });
        }
      },
    },
    el("h2", { text: "E você, o que gostaria de ganhar?" }),
    el("p", { class: "hint", text: "Quem tirou você vai ver isso. Pode mudar quando quiser." }),
    box("Do que você gosta?", "likes", "Ex.: livros, café, plantas, time do coração…"),
    box("Do que você não gosta?", "dislikes", "Ex.: perfume doce, chocolate amargo…"),
    box("Seus tamanhos", "sizes", "Ex.: camiseta M, calça 40, sapato 38"),
    saveButton,
  );
}

/** quem veio pelo link de alguém também pode criar o próprio sorteio */
function createOwnCard() {
  return el(
    "section",
    { class: "card own" },
    el("h2", { text: "Quer fazer um amigo secreto também?" }),
    el("p", { class: "hint", text: "Com a família, os amigos ou o trabalho. É de graça e sem cadastro." }),
    el("a", {
      class: "btn btn-sec",
      href: "/novo",
      text: "🎁 Criar meu amigo secreto",
      onclick: (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        // guarda o link pessoal para o "Voltar" do formulário levar de volta a ele
        history.pushState({ back: location.pathname }, "", "/novo");
        render();
      },
    }),
  );
}

function backFromParticipant() {
  const back = history.state?.back;
  return typeof back === "string" && new RegExp(`^/p/${ID}$`).test(back) ? back : null;
}

function showGift(token, r) {
  mount(
    centerPage(
      otherDeviceWarning(r),
      el("p", { class: "eyebrow", text: r.group.name }),
      el("h1", { text: `Olá, ${r.me.name}! 👋` }),
      el("p", { class: "lead", text: "Toque no presente para ver quem você tirou." }),
      el("button", {
        class: "gift-btn",
        "aria-label": "Abrir o presente e ver quem você tirou",
        text: "🎁",
        onclick: (e) => {
          e.currentTarget.classList.add("open");
          e.currentTarget.disabled = true;
          setTimeout(() => showReveal(token, r), 420);
        },
      }),
      el("p", { class: "muted small", text: "Confira se ninguém está olhando a sua tela. 🤫" }),
    ),
  );
}

function showReveal(token, r) {
  const gift = r.giftee;
  mount(
    page(
      otherDeviceWarning(r),
      el(
        "section",
        { class: "card reveal" },
        el("p", { class: "reveal-owner", text: `${r.me.name}, você tirou` }),
        el("p", { class: "reveal-name", text: gift.name }),
        el("p", { class: "muted", text: "🤫 Guarde segredo até a festa!" }),
      ),
      el(
        "section",
        { class: "card" },
        el("h2", { text: `O que ${gift.name} gostaria de ganhar` }),
        gift.wishes
          ? wishList(gift.wishes)
          : el("p", {
              class: "muted",
              text: `${gift.name} ainda não contou. Abra este link de novo mais perto da festa: pode ser que já tenha contado.`,
            }),
      ),
      eventCard(r.group),
      myWishesForm(token, r.me),
      createOwnCard(),
      el("p", { class: "foot", text: "Para ver de novo, é só tocar no mesmo link no WhatsApp." }),
    ),
  );
  window.scrollTo(0, 0);
  confetti();
}

function showWaiting(token, r) {
  mount(
    page(
      otherDeviceWarning(r),
      el("p", { class: "eyebrow", text: r.group.name }),
      el("h1", { text: `Olá, ${r.me.name}! 👋` }),
      el(
        "section",
        { class: "card" },
        el("h2", { text: "⏳ O sorteio ainda não foi feito" }),
        el("p", { text: "Quando for feito, é só abrir este mesmo link para ver quem você tirou." }),
      ),
      eventCard(r.group),
      myWishesForm(token, r.me),
      createOwnCard(),
    ),
  );
}

function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = el("div", { class: "confetti", "aria-hidden": "true" });
  const bits = ["🎉", "✨", "🎊", "⭐", "🎁"];
  for (let i = 0; i < 28; i++) {
    box.append(
      el("span", {
        text: bits[i % bits.length],
        style: `left:${Math.random() * 100}%;animation-delay:${Math.random() * 0.8}s;animation-duration:${2.2 + Math.random() * 1.6}s;font-size:${18 + Math.random() * 18}px`,
      }),
    );
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4800);
}

history.scrollRestoration = "manual";
render();
