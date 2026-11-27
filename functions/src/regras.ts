import { randomBytes } from "node:crypto";

// Regras PURAS de validação (sem Firebase). Toda mensagem de erro é para
// gente leiga ler: frase curta, sem jargão.

export const LIMITS = {
  groupName: 60,
  personName: 40,
  budget: 30,
  message: 300,
  wish: 300,
  minPeople: 3,
  maxPeople: 60,
  maxExclusions: 60,
  maxDevices: 6,
} as const;

/** erro que vai para a tela como está */
export class UserError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code?: string,
  ) {
    super(message);
  }
}

/** segredo para link: 18 bytes = 144 bits, 24 caracteres de base64url */
export const newToken = (): string => randomBytes(18).toString("base64url");

/** id interno curto de participante (não é segredo) */
export const newId = (): string => randomBytes(6).toString("base64url");

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;
export const isToken = (v: unknown): v is string =>
  typeof v === "string" && TOKEN_PATTERN.test(v);

export const DEVICE_PATTERN = /^[A-Za-z0-9_-]{12,64}$/;
export const isDeviceId = (v: unknown): v is string =>
  typeof v === "string" && DEVICE_PATTERN.test(v);

/** texto de uma linha: espaços juntados, cortado no limite */
export const oneLine = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";

/** texto de várias linhas: no máximo 6 linhas e o limite de caracteres */
export const multiLine = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  return v
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l, i, all) => l !== "" || (i > 0 && all[i - 1] !== ""))
    .slice(0, 6)
    .join("\n")
    .trim()
    .slice(0, max);
};

// WhatsApp de celular brasileiro: DDD + 9 números = 11 dígitos, (99) 99999-9999.
// A mesma regra está em public/app.js: mudar nos dois lados.

export type PhoneProblem = "incompleto";

/** só DDD + número: tira a pontuação, o zero da frente e o +55 */
export const phoneDigits = (raw: string): string => {
  let d = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (d.startsWith("55") && (raw.trim().startsWith("+") || d.length >= 12)) {
    d = d.slice(2);
  }
  return d;
};

/** null se tem os 11 números de um celular (DDD + 9 números) */
export const phoneProblem = (d: string): PhoneProblem | null =>
  d.length === 11 ? null : "incompleto";

const phoneMessage = (_problem: PhoneProblem, who: string): string =>
  `O WhatsApp de ${who} está incompleto. Coloque o DDD e os 9 números do celular: (11) 99999-9999.`;

/**
 * Telefone como o link do WhatsApp quer: 55 + DDD + número, só dígitos.
 * Vazio vira null (o WhatsApp é opcional).
 */
export const normalizePhone = (v: unknown, who: string): string | null => {
  if (typeof v !== "string") return null;
  const digits = phoneDigits(v);
  if (digits === "") return null;
  const problem = phoneProblem(digits);
  if (problem) throw new UserError(phoneMessage(problem, who));
  return `55${digits}`;
};

/** data da festa no formato do input (AAAA-MM-DD) ou null */
export const parseDate = (v: unknown): string | null => {
  if (typeof v !== "string" || v.trim() === "") return null;
  const value = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new UserError("A data da festa não está certa.");
  }
  const d = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    throw new UserError("A data da festa não está certa.");
  }
  return value;
};

/** quando apagar tudo (LGPD): 30 dias depois da festa, ou 120 sem data */
export const deleteAfterFor = (eventDate: string | null, now: Date): Date => {
  const day = 24 * 60 * 60 * 1000;
  if (eventDate) {
    const party = new Date(`${eventDate}T12:00:00Z`).getTime();
    return new Date(Math.max(party, now.getTime()) + 30 * day);
  }
  return new Date(now.getTime() + 120 * day);
};

export interface GroupFields {
  name: string;
  eventDate: string | null;
  budget: string | null;
  message: string | null;
}

export const parseGroupFields = (body: Record<string, unknown>): GroupFields => {
  const name = oneLine(body.name, LIMITS.groupName);
  if (name === "") throw new UserError("Dê um nome para a brincadeira.");
  return {
    name,
    eventDate: parseDate(body.eventDate),
    budget: oneLine(body.budget, LIMITS.budget) || null,
    message: multiLine(body.message, LIMITS.message) || null,
  };
};

export interface PersonInput {
  id: string | null;
  name: string;
  phone: string | null;
  isOrganizer: boolean;
}

/** lista de pessoas do formulário, validada (nomes repetidos não passam) */
export const parsePeople = (raw: unknown): PersonInput[] => {
  if (!Array.isArray(raw)) throw new UserError("Faltou a lista de pessoas.");
  const people: PersonInput[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const name = oneLine(r.name, LIMITS.personName);
    const phoneRaw = typeof r.phone === "string" ? r.phone : "";
    if (name === "" && phoneRaw.trim() === "") continue; // linha vazia
    if (name === "") throw new UserError("Tem um WhatsApp sem nome na lista.");
    people.push({
      id: typeof r.id === "string" && r.id.length <= 16 ? r.id : null,
      name,
      phone: normalizePhone(phoneRaw, name),
      isOrganizer: r.isOrganizer === true,
    });
  }
  if (people.length < LIMITS.minPeople) {
    throw new UserError(
      `Coloque pelo menos ${LIMITS.minPeople} pessoas para dar sorteio.`,
    );
  }
  if (people.length > LIMITS.maxPeople) {
    throw new UserError(`O limite é de ${LIMITS.maxPeople} pessoas.`);
  }
  const seen = new Set<string>();
  for (const p of people) {
    const key = p.name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
    if (seen.has(key)) {
      throw new UserError(
        `O nome "${p.name}" aparece duas vezes. Use um apelido ou sobrenome para diferenciar.`,
      );
    }
    seen.add(key);
  }
  if (people.filter((p) => p.isOrganizer).length > 1) {
    throw new UserError("Só uma pessoa pode ser marcada como você.");
  }
  return people;
};

export interface Wishes {
  likes: string;
  dislikes: string;
  sizes: string;
}

export const parseWishes = (raw: unknown): Wishes | null => {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const wishes = {
    likes: multiLine(r.likes, LIMITS.wish),
    dislikes: multiLine(r.dislikes, LIMITS.wish),
    sizes: multiLine(r.sizes, LIMITS.wish),
  };
  return wishes.likes || wishes.dislikes || wishes.sizes ? wishes : null;
};
