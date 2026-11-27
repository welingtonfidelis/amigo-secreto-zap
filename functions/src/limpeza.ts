import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { REGION, deleteGroupDeep } from "./api";

// LGPD: os nomes e telefones só servem para a brincadeira. Todo dia apaga
// os grupos que passaram do prazo (30 dias depois da festa, ou 120 dias
// depois de criados quando não têm data).
export const limpeza = onSchedule(
  {
    schedule: "every day 04:00",
    timeZone: "America/Sao_Paulo",
    region: REGION,
  },
  async () => {
    const old = await getFirestore()
      .collection("groups")
      .where("deleteAfter", "<=", Timestamp.now())
      .limit(100)
      .get();
    for (const g of old.docs) await deleteGroupDeep(g.ref);
    logger.info("limpeza", { apagados: old.size });
  },
);
