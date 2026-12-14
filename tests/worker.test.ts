import { afterEach, describe, expect, it, vi } from "vitest";
import { lerExterno } from "../scripts/lib/externo";
import type { Config } from "../scripts/lib/types";
import worker from "../worker/src/index";
import { CONFIG_EMBUTIDA, carregarConfig } from "../worker/src/verificar";

const configMinima: Config = {
  site: { nome: "S", url: "https://s.test", contato: "https://s.test", ajuda: "https://s.test", intervaloMin: 5 },
  padroes: { timeoutMs: 1000, latenciaMaxMs: 5000, falhasParaConfirmar: 2 },
  grupos: [
    {
      id: "g",
      nome: "G",
      componentes: [
        { id: "g-ok", nome: "Bom", url: "https://alvo.test/ok", esperado: 200 },
        { id: "g-fora", nome: "Fora", url: "https://alvo.test/fora", esperado: 200 },
      ],
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("carregarConfig", () => {
  it("usa a config da main quando o GitHub responde e ela é válida", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(configMinima), { status: 200 }));
    const cfg = await carregarConfig("dono/repo", "main", f as unknown as typeof fetch);
    expect(cfg).toEqual(configMinima);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://raw.githubusercontent.com/dono/repo/main/status.config.json",
    );
  });

  it("cai na config embutida se o GitHub falha, devolve lixo ou aponta URL não-https", async () => {
    const falha = vi.fn(async () => {
      throw new Error("rede");
    });
    expect(await carregarConfig("d/r", "main", falha as unknown as typeof fetch)).toBe(CONFIG_EMBUTIDA);

    const lixo = vi.fn(async () => new Response('{"x":1}', { status: 200 }));
    expect(await carregarConfig("d/r", "main", lixo as unknown as typeof fetch)).toBe(CONFIG_EMBUTIDA);

    const http = structuredClone(configMinima);
    http.grupos[0]!.componentes[0]!.url = "http://interno.local/x";
    const inseguro = vi.fn(async () => new Response(JSON.stringify(http), { status: 200 }));
    expect(await carregarConfig("d/r", "main", inseguro as unknown as typeof fetch)).toBe(CONFIG_EMBUTIDA);

    const erro500 = vi.fn(async () => new Response("x", { status: 500 }));
    expect(await carregarConfig("d/r", "main", erro500 as unknown as typeof fetch)).toBe(CONFIG_EMBUTIDA);
  });

  it("a config embutida é válida e todas as URLs são https", () => {
    for (const g of CONFIG_EMBUTIDA.grupos) {
      for (const c of g.componentes) expect(c.url.startsWith("https://")).toBe(true);
    }
  });
});

describe("Worker scheduled", () => {
  const env = { GITHUB_TOKEN: "tok", REPO: "dono/repo", WORKFLOW: "sonda.yml", REF: "main" };

  function rodar(): { esperar: () => Promise<void> } {
    const pendentes: Promise<unknown>[] = [];
    void worker.scheduled({}, env, { waitUntil: (p) => void pendentes.push(p) });
    return { esperar: async () => void (await Promise.all(pendentes)) };
  }

  it("checa os componentes e dispara a sonda com o veredito no input `externo`", async () => {
    const disparos: { url: string; corpo: { ref: string; inputs?: { externo: string } } }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("https://raw.githubusercontent.com/")) {
          return new Response(JSON.stringify(configMinima), { status: 200 });
        }
        if (url.startsWith("https://api.github.com/")) {
          disparos.push({ url, corpo: JSON.parse(init?.body as string) });
          return new Response(null, { status: 204 });
        }
        if (url === "https://alvo.test/ok") return new Response("ok", { status: 200 });
        return new Response("erro", { status: 501 }); // o componente "fora"
      }),
    );

    const { esperar } = rodar();
    await esperar();

    expect(disparos).toHaveLength(1);
    expect(disparos[0]!.url).toBe("https://api.github.com/repos/dono/repo/actions/workflows/sonda.yml/dispatches");
    expect(disparos[0]!.corpo.ref).toBe("main");
    const v = lerExterno(disparos[0]!.corpo.inputs?.externo, new Date());
    expect(v?.resultados["g-ok"]?.classe).toBe("ok");
    expect(v?.resultados["g-fora"]?.classe).toBe("fora");
  }, 15_000);

});
