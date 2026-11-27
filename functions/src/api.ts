import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import {
  DocumentReference,
  FieldValue,
  QueryDocumentSnapshot,
  Timestamp,
  WriteBatch,
  getFirestore,
} from "firebase-admin/firestore";
import {
  LIMITS,
  PersonInput,
  UserError,
  Wishes,
  deleteAfterFor,
  isDeviceId,
  isToken,
  newId,
  newToken,
  parseGroupFields,
  parsePeople,
  parseWishes,
} from "./regras";
import { drawGiftees } from "./sorteio";

// API do site, atrás do rewrite `/api/**` do Hosting. O navegador nunca lê o
// Firestore: as regras negam tudo e só esta função conhece os pares.
//
// Dois segredos, os dois em links:
// - o id do grupo é a chave do organizador (`/o/<groupId>`);
// - cada participante tem o seu token (`/p/<token>`), que só abre o dele.
// A resposta do organizador NUNCA leva `giftee` (quem tirou quem).

export const REGION = "southamerica-east1";

type Body = Record<string, unknown>;

interface Device {
  id: string;
  at: Timestamp;
}

export interface GroupDoc {
  name: string;
  eventDate: string | null;
  budget: string | null;
  message: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  drawnAt: Timestamp | null;
  drawCount: number;
  /** pares que não se tiram (Firestore não guarda lista dentro de lista) */
  exclusions: { a: string; b: string }[];
  deleteAfter: Timestamp;
}

export interface ParticipantDoc {
  name: string;
  phone: string | null;
  token: string;
  order: number;
  isOrganizer: boolean;
  wishes: Wishes | null;
  wishesAt: Timestamp | null;
  /** quando o organizador tocou em "Enviar" */
  sentAt: Timestamp | null;
  /** aparelhos que confirmaram "sou eu" neste link (o primeiro é o dono) */
  devices: Device[];
  /** última vez que viu o resultado */
  seenAt: Timestamp | null;
  /** id de quem esta pessoa tirou */
  giftee: string | null;
}

const db = () => getFirestore();
const groupRef = (gid: string) => db().collection("groups").doc(gid);
const linkRef = (token: string) => db().collection("links").doc(token);
const iso = (t: Timestamp | null | undefined) =>
  t ? t.toDate().toISOString() : null;

const NOT_FOUND_GROUP = "Este sorteio não existe mais. Ele pode ter sido apagado.";
const NOT_FOUND_LINK =
  "Este link não vale mais. Peça um novo para quem organizou o amigo secreto.";

// ------------------------------------------------------------ organizador

const loadGroup = async (gid: unknown) => {
  if (!isToken(gid)) throw new UserError(NOT_FOUND_GROUP, 404);
  const ref = groupRef(gid);
  const [snap, people] = await Promise.all([
    ref.get(),
    ref.collection("participants").orderBy("order").get(),
  ]);
  if (!snap.exists) throw new UserError(NOT_FOUND_GROUP, 404);
  return { gid, ref, group: snap.data() as GroupDoc, people: people.docs };
};

const adminView = (
  gid: string,
  group: GroupDoc,
  people: QueryDocumentSnapshot[],
) => ({
  groupId: gid,
  group: {
    name: group.name,
    eventDate: group.eventDate,
    budget: group.budget,
    message: group.message,
    drawnAt: iso(group.drawnAt),
    exclusions: (group.exclusions ?? []).map((e) => [e.a, e.b]),
  },
  participants: people.map((doc) => {
    const p = doc.data() as ParticipantDoc;
    const devices = p.devices ?? [];
    const sawThisDraw =
      !!p.seenAt &&
      !!group.drawnAt &&
      p.seenAt.toMillis() >= group.drawnAt.toMillis();
    return {
      id: doc.id,
      name: p.name,
      phone: p.phone,
      token: p.token,
      isOrganizer: p.isOrganizer,
      sentAt: iso(p.sentAt),
      openedAt: devices.length > 0 ? iso(devices[0].at) : null,
      deviceCount: devices.length,
      seenAt: sawThisDraw ? iso(p.seenAt) : null,
      hasWishes: !!p.wishes,
    };
  }),
});

const addPerson = (
  batch: WriteBatch,
  ref: DocumentReference,
  gid: string,
  p: PersonInput,
  order: number,
) => {
  const pid = newId();
  const token = newToken();
  const doc: ParticipantDoc = {
    name: p.name,
    phone: p.phone,
    token,
    order,
    isOrganizer: p.isOrganizer,
    wishes: null,
    wishesAt: null,
    sentAt: null,
    devices: [],
    seenAt: null,
    giftee: null,
  };
  batch.create(ref.collection("participants").doc(pid), doc);
  batch.create(linkRef(token), { gid, pid });
};

const createGroup = async (body: Body) => {
  const fields = parseGroupFields(body);
  const people = parsePeople(body.participants);
  const now = Timestamp.now();
  const gid = newToken();
  const ref = groupRef(gid);
  const batch = db().batch();
  const group: GroupDoc = {
    ...fields,
    createdAt: now,
    updatedAt: now,
    drawnAt: null,
    drawCount: 0,
    exclusions: [],
    deleteAfter: Timestamp.fromDate(
      deleteAfterFor(fields.eventDate, now.toDate()),
    ),
  };
  batch.create(ref, group);
  people.forEach((p, order) => addPerson(batch, ref, gid, p, order));
  await batch.commit();
  logger.info("grupo criado", { people: people.length });
  return { groupId: gid };
};

const updateGroup = async (body: Body) => {
  const { gid, ref, group, people } = await loadGroup(body.groupId);
  const fields = parseGroupFields(body);
  const incoming = parsePeople(body.participants);
  const existing = new Map(people.map((d) => [d.id, d]));
  const kept = new Set(
    incoming.flatMap((p) => (p.id && existing.has(p.id) ? [p.id] : [])),
  );
  const removed = people.filter((d) => !kept.has(d.id));
  const added = incoming.filter((p) => !p.id || !existing.has(p.id));
  const peopleChanged = removed.length > 0 || added.length > 0;
  const undraw = !!group.drawnAt && peopleChanged;
  if (undraw && body.confirmUndraw !== true) {
    throw new UserError(
      "Mudar quem participa desfaz o sorteio.",
      409,
      "needs-undraw",
    );
  }

  const now = Timestamp.now();
  const batch = db().batch();
  batch.update(ref, {
    ...fields,
    updatedAt: now,
    deleteAfter: Timestamp.fromDate(
      deleteAfterFor(fields.eventDate, now.toDate()),
    ),
    exclusions: (group.exclusions ?? []).filter(
      (e) => kept.has(e.a) && kept.has(e.b),
    ),
    ...(undraw ? { drawnAt: null } : {}),
  });
  incoming.forEach((p, order) => {
    const doc = p.id ? existing.get(p.id) : undefined;
    if (doc) {
      batch.update(doc.ref, {
        name: p.name,
        phone: p.phone,
        order,
        isOrganizer: p.isOrganizer,
        ...(undraw ? { giftee: null } : {}),
      });
    } else {
      addPerson(batch, ref, gid, p, order);
    }
  });
  for (const d of removed) {
    batch.delete(d.ref);
    batch.delete(linkRef((d.data() as ParticipantDoc).token));
  }
  await batch.commit();
  return { ok: true, undrawn: undraw };
};

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const setExclusions = async (body: Body) => {
  const { ref, group, people } = await loadGroup(body.groupId);
  if (!Array.isArray(body.pairs)) throw new UserError("Faltaram os pares.");
  const ids = new Set(people.map((d) => d.id));
  const seen = new Set<string>();
  const pairs: { a: string; b: string }[] = [];
  for (const raw of body.pairs) {
    if (!Array.isArray(raw) || raw.length !== 2) continue;
    const [a, b] = raw;
    if (typeof a !== "string" || typeof b !== "string" || a === b) continue;
    if (!ids.has(a) || !ids.has(b)) {
      throw new UserError(
        "Uma das pessoas dessa regra não está mais na lista. Atualize a página.",
      );
    }
    const key = pairKey(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ a, b });
  }
  if (pairs.length > LIMITS.maxExclusions) {
    throw new UserError(`O limite é de ${LIMITS.maxExclusions} regras.`);
  }
  const possible = drawGiftees(
    people.map((d) => d.id),
    pairs.map((p) => [p.a, p.b] as const),
  );
  if (!possible) {
    throw new UserError(
      "Com essas regras não tem como sortear: alguém ficaria sem ninguém para tirar.",
      400,
      "impossible",
    );
  }
  const before = new Set((group.exclusions ?? []).map((e) => pairKey(e.a, e.b)));
  const changed =
    before.size !== seen.size || [...seen].some((k) => !before.has(k));
  const undraw = !!group.drawnAt && changed;
  if (undraw && body.confirmUndraw !== true) {
    throw new UserError(
      "Mudar as regras desfaz o sorteio.",
      409,
      "needs-undraw",
    );
  }
  const batch = db().batch();
  batch.update(ref, {
    exclusions: pairs,
    updatedAt: Timestamp.now(),
    ...(undraw ? { drawnAt: null } : {}),
  });
  if (undraw) for (const d of people) batch.update(d.ref, { giftee: null });
  await batch.commit();
  return { ok: true, undrawn: undraw };
};

const drawGroup = async (body: Body) => {
  const { ref, group, people } = await loadGroup(body.groupId);
  if (people.length < LIMITS.minPeople) {
    throw new UserError(
      `Coloque pelo menos ${LIMITS.minPeople} pessoas para dar sorteio.`,
    );
  }
  const result = drawGiftees(
    people.map((d) => d.id),
    (group.exclusions ?? []).map((e) => [e.a, e.b] as const),
  );
  if (!result) {
    throw new UserError(
      "Com as regras de quem não pode tirar quem, não tem como sortear. Tire alguma regra e tente de novo.",
      400,
      "impossible",
    );
  }
  const now = Timestamp.now();
  const batch = db().batch();
  for (const d of people) batch.update(d.ref, { giftee: result[d.id] });
  batch.update(ref, {
    drawnAt: now,
    drawCount: FieldValue.increment(1),
    updatedAt: now,
  });
  await batch.commit();
  logger.info("sorteio feito", { people: people.length });
  return { ok: true };
};

const markSent = async (body: Body) => {
  const { people } = await loadGroup(body.groupId);
  const doc = people.find((d) => d.id === body.participantId);
  if (!doc) throw new UserError("Essa pessoa não está mais na lista.", 404);
  await doc.ref.update({ sentAt: Timestamp.now() });
  return { ok: true };
};

/** apaga o grupo, as pessoas e os links (também usado pela limpeza) */
export const deleteGroupDeep = async (ref: DocumentReference) => {
  const people = await ref.collection("participants").get();
  const batch = db().batch();
  for (const d of people.docs) {
    batch.delete(linkRef((d.data() as ParticipantDoc).token));
  }
  await batch.commit();
  await db().recursiveDelete(ref);
};

const deleteGroup = async (body: Body) => {
  const { ref } = await loadGroup(body.groupId);
  await deleteGroupDeep(ref);
  return { ok: true };
};

// ------------------------------------------------------------ participante

const loadLink = async (token: unknown) => {
  if (!isToken(token)) throw new UserError(NOT_FOUND_LINK, 404);
  const link = await linkRef(token).get();
  if (!link.exists) throw new UserError(NOT_FOUND_LINK, 404);
  const { gid, pid } = link.data() as { gid: string; pid: string };
  const gref = groupRef(gid);
  const pref = gref.collection("participants").doc(pid);
  const [g, p] = await Promise.all([gref.get(), pref.get()]);
  if (!g.exists || !p.exists) throw new UserError(NOT_FOUND_LINK, 404);
  return {
    gref,
    pref,
    group: g.data() as GroupDoc,
    me: p.data() as ParticipantDoc,
  };
};

const publicGroup = (g: GroupDoc) => ({
  name: g.name,
  eventDate: g.eventDate,
  budget: g.budget,
  message: g.message,
});

/**
 * Sem `confirm`: só o nome do dono do link, para a pergunta "é você?".
 * Com `confirm`: registra o aparelho e, se já sorteou, devolve quem tirou.
 * Abrir em outro aparelho não bloqueia, mas avisa (`otherDeviceAt`).
 */
const me = async (body: Body) => {
  const { gref, pref, group, me } = await loadLink(body.token);
  const base = {
    group: publicGroup(group),
    me: { name: me.name, wishes: me.wishes },
    drawn: !!group.drawnAt,
  };
  if (body.confirm !== true) return base;
  if (!isDeviceId(body.deviceId)) {
    throw new UserError("Não deu para abrir neste navegador. Tente de novo.");
  }
  const deviceId = body.deviceId;
  const devices = me.devices ?? [];
  const other = devices.find((d) => d.id !== deviceId);
  const update: Record<string, unknown> = {};
  if (
    !devices.some((d) => d.id === deviceId) &&
    devices.length < LIMITS.maxDevices
  ) {
    update.devices = [...devices, { id: deviceId, at: Timestamp.now() }];
  }
  let giftee: { name: string; wishes: Wishes | null } | null = null;
  if (group.drawnAt && me.giftee) {
    const g = await gref.collection("participants").doc(me.giftee).get();
    if (g.exists) {
      const gd = g.data() as ParticipantDoc;
      giftee = { name: gd.name, wishes: gd.wishes };
      update.seenAt = Timestamp.now();
    }
  }
  if (Object.keys(update).length > 0) await pref.update(update);
  return { ...base, giftee, otherDeviceAt: other ? iso(other.at) : null };
};

const saveWishes = async (body: Body) => {
  const { pref } = await loadLink(body.token);
  const wishes = parseWishes(body.wishes);
  await pref.update({ wishes, wishesAt: Timestamp.now() });
  return { ok: true, wishes };
};

// ------------------------------------------------------------ roteador

const routes: Record<string, (body: Body) => Promise<unknown>> = {
  "/groups/create": createGroup,
  "/admin/get": async (body) => {
    const { gid, group, people } = await loadGroup(body.groupId);
    return adminView(gid, group, people);
  },
  "/admin/update": updateGroup,
  "/admin/exclusions": setExclusions,
  "/admin/draw": drawGroup,
  "/admin/sent": markSent,
  "/admin/delete": deleteGroup,
  "/me": me,
  "/me/wishes": saveWishes,
};

export const api = onRequest(
  { region: REGION, maxInstances: 10, timeoutSeconds: 30 },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.status(405).json({ error: "Use POST." });
      return;
    }
    // pelo Hosting chega `/api/me`; chamando a função direto, só `/me`
    const route = req.path.replace(/^\/api(?=\/)/, "").replace(/\/+$/, "");
    const handler = routes[route];
    if (!handler) {
      res.status(404).json({ error: "Caminho não encontrado." });
      return;
    }
    const body: Body =
      typeof req.body === "object" && req.body !== null ? req.body : {};
    try {
      res.json(await handler(body));
    } catch (e) {
      if (e instanceof UserError) {
        res.status(e.status).json({ error: e.message, code: e.code });
        return;
      }
      logger.error("api falhou", { route, error: String(e) });
      res
        .status(500)
        .json({ error: "Algo deu errado aqui. Tente de novo em instantes." });
    }
  },
);
