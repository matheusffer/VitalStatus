// Segunda opinião da sonda: o Worker do Cloudflare checa os mesmos componentes, a partir
// da rede dele, e manda o resultado junto do disparo do workflow (`inputs.externo`).
//
// Por quê: o runner do GitHub às vezes não alcança vários serviços de uma vez por ~10 min
// (visto em 14/12/2026: o log do Traefik do ERP não recebeu o pedido da sonda, enquanto o
// ERP respondia 200 à própria VPS). Um serviço só conta como com problema quando NENHUM
// dos dois pontos de observação consegue usá-lo.
//
// Sem dependência de Node: este arquivo roda também dentro do Worker.
import type { Classe, Resultado } from "./types";

/** Idade máxima do veredito. Reexecutar um run antigo reaproveitaria o mesmo input. */
export const IDADE_MAX_EXTERNO_MS = 5 * 60 * 1000;

export interface VeredictoExterno {
  versao: 1;
  /** ISO 8601 UTC do momento em que o Worker checou. */
  em: string;
  resultados: Record<string, Resultado>;
}

const CLASSES: readonly string[] = ["ok", "degradado", "fora"];

function peso(c: Classe): number {
  return c === "fora" ? 2 : c === "degradado" ? 1 : 0;
}

export function serializarExterno(v: VeredictoExterno): string {
  return JSON.stringify(v);
}

/**
 * Lê o input `externo`. Devolve `null` (e a sonda segue só com a checagem local) quando
 * está vazio, malformado, de versão desconhecida ou velho demais. Nunca lança.
 */
export function lerExterno(
  texto: string | undefined,
  agora: Date,
  idadeMaxMs: number = IDADE_MAX_EXTERNO_MS,
): VeredictoExterno | null {
  if (!texto || !texto.trim()) return null;
  let bruto: unknown;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!bruto || typeof bruto !== "object") return null;
  const v = bruto as { versao?: unknown; em?: unknown; resultados?: unknown };
  if (v.versao !== 1 || typeof v.em !== "string") return null;
  const quando = Date.parse(v.em);
  if (Number.isNaN(quando)) return null;
  const idade = agora.getTime() - quando;
  // Relógio do Worker pode estar alguns segundos à frente: tolera 1 min, não mais.
  if (idade > idadeMaxMs || idade < -60_000) return null;
  if (!v.resultados || typeof v.resultados !== "object" || Array.isArray(v.resultados)) return null;

  const resultados: Record<string, Resultado> = {};
  for (const [id, r] of Object.entries(v.resultados as Record<string, unknown>)) {
    if (!r || typeof r !== "object") continue;
    const x = r as { classe?: unknown; ms?: unknown; http?: unknown; erro?: unknown };
    if (typeof x.classe !== "string" || !CLASSES.includes(x.classe)) continue;
    const item: Resultado = {
      classe: x.classe as Classe,
      ms: typeof x.ms === "number" && Number.isFinite(x.ms) ? x.ms : 0,
    };
    if (typeof x.http === "number") item.http = x.http;
    if (typeof x.erro === "string") item.erro = x.erro.slice(0, 200);
    resultados[id] = item;
  }
  return { versao: 1, em: v.em, resultados };
}

export interface Correcao {
  id: string;
  local: Classe;
  externo: Classe;
}

/**
 * "Melhor de duas": se o Worker viu o componente melhor que a sonda, vale o do Worker.
 * O contrário nunca vale: o Worker piorando um resultado que a sonda viu bom abriria
 * incidente por falha da rede dele.
 */
export function combinar(
  locais: Record<string, Resultado>,
  externo: VeredictoExterno | null,
): { resultados: Record<string, Resultado>; correcoes: Correcao[] } {
  if (!externo) return { resultados: locais, correcoes: [] };
  const resultados: Record<string, Resultado> = { ...locais };
  const correcoes: Correcao[] = [];
  for (const [id, local] of Object.entries(locais)) {
    const ext = externo.resultados[id];
    if (!ext) continue;
    if (peso(ext.classe) < peso(local.classe)) {
      resultados[id] = ext;
      correcoes.push({ id, local: local.classe, externo: ext.classe });
    }
  }
  return { resultados, correcoes };
}
