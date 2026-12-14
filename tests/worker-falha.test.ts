import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/src/index";

// A segunda opinião é um complemento: se ela quebrar, a sonda precisa ser disparada do
// mesmo jeito (a página não pode parar de atualizar por causa dela).
vi.mock("../worker/src/verificar", () => ({
  carregarConfig: vi.fn(async () => {
    throw new Error("falha simulada na checagem");
  }),
  verificar: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

describe("Worker scheduled com a segunda opinião quebrada", () => {
  it("dispara a sonda sem inputs", async () => {
    const corpos: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        corpos.push(JSON.parse(init?.body as string));
        return new Response(null, { status: 204 });
      }),
    );
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pendentes: Promise<unknown>[] = [];
    await worker.scheduled(
      {},
      { GITHUB_TOKEN: "tok", REPO: "dono/repo", WORKFLOW: "sonda.yml", REF: "main" },
      { waitUntil: (p) => void pendentes.push(p) },
    );
    await Promise.all(pendentes);

    expect(corpos).toEqual([{ ref: "main" }]);
    expect(aviso).toHaveBeenCalled();
    aviso.mockRestore();
  });
});
