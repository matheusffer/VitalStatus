// Segunda opinião da sonda: checa os mesmos componentes do `status.config.json`, com a
// mesma lógica de `scripts/lib/check.ts`, a partir da rede do Cloudflare.
import configEmbutida from "../../status.config.json";
import { checarTudo } from "../../scripts/lib/check";
import type { VeredictoExterno } from "../../scripts/lib/externo";
import type { Config } from "../../scripts/lib/types";

/** Config que veio junto do deploy do Worker. É o plano B se o GitHub não responder. */
export const CONFIG_EMBUTIDA = configEmbutida as unknown as Config;

function configValida(x: unknown): x is Config {
  if (!x || typeof x !== "object") return false;
  const c = x as Partial<Config>;
  if (!c.padroes || typeof c.padroes.timeoutMs !== "number" || typeof c.padroes.latenciaMaxMs !== "number") {
    return false;
  }
  if (!Array.isArray(c.grupos) || c.grupos.length === 0) return false;
  return c.grupos.every(
    (g) =>
      g &&
      Array.isArray(g.componentes) &&
      g.componentes.every((k) => typeof k?.id === "string" && typeof k?.url === "string" && k.url.startsWith("https://")),
  );
}

/**
 * Lê a config atual da `main` (assim, componente novo entra sem redeploy do Worker).
 * Qualquer falha ou formato estranho cai na config embutida.
 */
export async function carregarConfig(
  repo: string,
  ref: string,
  f: typeof fetch = fetch,
): Promise<Config> {
  try {
    const resp = await f(`https://raw.githubusercontent.com/${repo}/${ref}/status.config.json`, {
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const dados: unknown = await resp.json();
      if (configValida(dados)) return dados;
    }
  } catch {
    // cai no plano B
  }
  return CONFIG_EMBUTIDA;
}

export async function verificar(config: Config, agora: Date = new Date()): Promise<VeredictoExterno> {
  const resultados = await checarTudo(config);
  return { versao: 1, em: agora.toISOString(), resultados };
}
