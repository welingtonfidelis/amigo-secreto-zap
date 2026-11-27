import { randomInt } from "node:crypto";

// Sorteio PURO (sem Firebase): quem dá presente para quem.
//
// Primeiro tenta uma roda única (A→B→C→…→A): na festa a revelação vira uma
// corrente, cada um entrega e o próximo continua, sem a roda fechar no meio.
// Se as restrições (casais etc.) não deixam, aceita várias rodas menores.

export type Pair = readonly [string, string];

/** par sem ordem: "A não tira B" vale também para "B não tira A" */
const pairKey = (a: string, b: string): string =>
  a < b ? `${a}|${b}` : `${b}|${a}`;

/** Fisher-Yates com aleatoriedade criptográfica */
export const shuffle = <T>(items: readonly T[]): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** tentativas de roda única antes de partir para várias rodas */
const CYCLE_TRIES = 4000;
/** teto de passos do backtracking, para nunca travar a função */
const MAX_STEPS = 200_000;

/**
 * Devolve `{ quemDa: quemRecebe }` ou `null` se as restrições tornam o
 * sorteio impossível. Ninguém tira a si mesmo nem alguém de um par proibido.
 */
export const drawGiftees = (
  ids: readonly string[],
  exclusions: readonly Pair[] = [],
): Record<string, string> | null => {
  const n = ids.length;
  if (n < 2) return null;
  const blocked = new Set(exclusions.map(([a, b]) => pairKey(a, b)));
  const can = (giver: string, receiver: string): boolean =>
    giver !== receiver && !blocked.has(pairKey(giver, receiver));

  // 1) roda única
  for (let t = 0; t < CYCLE_TRIES; t++) {
    const order = shuffle(ids);
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      ok = can(order[i], order[(i + 1) % n]);
    }
    if (ok) {
      const result: Record<string, string> = {};
      for (let i = 0; i < n; i++) result[order[i]] = order[(i + 1) % n];
      return result;
    }
  }

  // 2) várias rodas: backtracking em ordem sorteada
  const givers = shuffle(ids);
  const free = new Set(ids);
  const result: Record<string, string> = {};
  let steps = 0;
  const place = (i: number): boolean => {
    if (i === n) return true;
    if (++steps > MAX_STEPS) return false;
    const giver = givers[i];
    for (const receiver of shuffle([...free])) {
      if (!can(giver, receiver)) continue;
      free.delete(receiver);
      result[giver] = receiver;
      if (place(i + 1)) return true;
      free.add(receiver);
      delete result[giver];
    }
    return false;
  };
  return place(0) ? result : null;
};
