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
  fetch?: typeof fetch;
}

export async function dispararSonda(o: OpcoesDisparo): Promise<void> {
  const f = o.fetch ?? fetch;
  const url = `https://api.github.com/repos/${o.repo}/actions/workflows/${o.workflow}/dispatches`;
  const resp = await f(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${o.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "vital-status-disparador",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: o.ref }),
  });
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
