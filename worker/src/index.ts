// Relógio e segunda opinião da página de status.
//
// 1) Relógio: a cada 5 min chama a API do GitHub e dispara a sonda. Existe porque o
//    `schedule` do GitHub Actions é best-effort e, em repositório público, chegou a rodar
//    de 8 em 8 horas (medido em 02/12/2026).
// 2) Segunda opinião: antes de disparar, checa os componentes a partir da rede do
//    Cloudflare e manda o resultado no input `externo`. O runner do GitHub às vezes não
//    alcança vários serviços de uma vez por ~10 min (14/12/2026), o que gerava incidentes
//    falsos. A sonda só considera um serviço com problema se os dois pontos falharem.
//
// Quem grava o estado, avisa no Telegram e publica a página continua sendo `sonda.yml`.
import { dispararSonda } from "./disparar";
import { serializarExterno } from "../../scripts/lib/externo";
import { carregarConfig, verificar } from "./verificar";

interface Env {
  /** Secret (wrangler secret put GITHUB_TOKEN). */
  GITHUB_TOKEN: string;
  REPO: string;
  WORKFLOW: string;
  REF: string;
}

async function executar(env: Env): Promise<void> {
  let inputs: Record<string, string> | undefined;
  try {
    const config = await carregarConfig(env.REPO, env.REF);
    inputs = { externo: serializarExterno(await verificar(config)) };
  } catch (err) {
    // A segunda opinião é um complemento: se falhar, a sonda dispara do mesmo jeito.
    console.warn("segunda opinião indisponível:", err instanceof Error ? err.message : String(err));
  }
  await dispararSonda({
    token: env.GITHUB_TOKEN,
    repo: env.REPO,
    workflow: env.WORKFLOW,
    ref: env.REF,
    inputs,
  });
}

export default {
  async scheduled(_evento: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    ctx.waitUntil(executar(env));
  },
};
