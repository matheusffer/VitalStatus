// Dispara o workflow da sonda pela API do GitHub. Função pura (fetch injetável)
// para ser testada sem rede e reaproveitada pelo Worker.

export interface OpcoesDisparo {
  /** Token fine-grained do GitHub (permissão Actions: Read and write, só neste repo). */
  token: string;
  /** `dono/repo`. */
  repo: string;
  /** Arquivo do workflow. */
  workflow: string;
  /** Branch (ref) que o workflow roda. */
  ref: string;
  /** Inputs do `workflow_dispatch` (ex.: `externo`, o veredito do Worker). */
  inputs?: Record<string, string>;
  fetch?: typeof fetch;
}

async function postar(o: OpcoesDisparo, inputs: Record<string, string> | undefined): Promise<Response> {
  const f = o.fetch ?? fetch;
  const url = `https://api.github.com/repos/${o.repo}/actions/workflows/${o.workflow}/dispatches`;
  const corpo: { ref: string; inputs?: Record<string, string> } = { ref: o.ref };
  if (inputs && Object.keys(inputs).length > 0) corpo.inputs = inputs;
  return f(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${o.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "vital-status-disparador",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(corpo),
  });
}

export async function dispararSonda(o: OpcoesDisparo): Promise<void> {
  let resp = await postar(o, o.inputs);
  // 422 com inputs = o workflow da `main` ainda não declara o input (Worker publicado antes
  // do merge). Dispara sem ele: a página continua em tempo real, só sem a segunda opinião.
  if (resp.status === 422 && o.inputs && Object.keys(o.inputs).length > 0) {
    console.warn("GitHub recusou os inputs (HTTP 422); disparando a sonda sem a segunda opinião");
    resp = await postar(o, undefined);
  }
  // 204 = disparado. Qualquer outra coisa vira erro, para aparecer como falha no painel do Cloudflare.
  if (resp.status !== 204) {
    const corpo = (await resp.text().catch(() => "")).slice(0, 300);
    const dica =
      resp.status === 401 || resp.status === 403 || resp.status === 404
        ? " (token inválido, vencido ou sem permissão Actions: write neste repositório)"
        : "";
    throw new Error(`GitHub respondeu HTTP ${resp.status}${dica}: ${corpo}`);
  }
}
