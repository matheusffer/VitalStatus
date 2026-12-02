// Relógio da página de status: a cada 5 min chama a API do GitHub e dispara a sonda.
// Existe porque o `schedule` do GitHub Actions é best-effort e, em repositório público,
// chegou a rodar de 8 em 8 horas (medido em 02/12/2026). O Worker só dispara; quem checa,
// grava o estado e publica a página continua sendo o workflow `sonda.yml`.
import { dispararSonda } from "./disparar";

interface Env {
  /** Secret (wrangler secret put GITHUB_TOKEN). */
  GITHUB_TOKEN: string;
  REPO: string;
  WORKFLOW: string;
  REF: string;
}

export default {
  async scheduled(_evento: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    ctx.waitUntil(
      dispararSonda({ token: env.GITHUB_TOKEN, repo: env.REPO, workflow: env.WORKFLOW, ref: env.REF }),
    );
  },
};
