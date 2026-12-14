import { describe, expect, it, vi } from "vitest";
import { dispararSonda } from "../worker/src/disparar";

const base = { token: "tok", repo: "dono/repo", workflow: "sonda.yml", ref: "main" };

describe("dispararSonda", () => {
  it("faz POST no endpoint de dispatch com token e ref, e aceita 204", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    await dispararSonda({ ...base, fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/dono/repo/actions/workflows/sonda.yml/dispatches");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ ref: "main" });
  });

  it("manda os inputs no corpo quando existem", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    await dispararSonda({ ...base, inputs: { externo: '{"versao":1}' }, fetch: f as unknown as typeof fetch });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ ref: "main", inputs: { externo: '{"versao":1}' } });
  });

  it("422 com inputs (workflow ainda sem o input): redispara sem inputs e aceita o 204", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"message":"Unexpected inputs provided"}', { status: 422 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await dispararSonda({ ...base, inputs: { externo: "x" }, fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(2);
    const [, init2] = f.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(init2.body as string)).toEqual({ ref: "main" });
    aviso.mockRestore();
  });

  it("422 sem inputs continua sendo erro (não entra em laço)", async () => {
    const f = vi.fn(async () => new Response("x", { status: 422 }));
    await expect(dispararSonda({ ...base, fetch: f as unknown as typeof fetch })).rejects.toThrow(/HTTP 422/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("lança erro com dica quando o token é recusado e não vaza o token", async () => {
    const f = vi.fn(async () => new Response('{"message":"Bad credentials"}', { status: 401 }));
    const p = dispararSonda({ ...base, fetch: f as unknown as typeof fetch });
    await expect(p).rejects.toThrow(/HTTP 401.*token inválido/);
    await p.catch((e: Error) => expect(e.message).not.toContain("tok\""));
  });

  it("lança erro em falha de servidor", async () => {
    const f = vi.fn(async () => new Response("oops", { status: 502 }));
    await expect(dispararSonda({ ...base, fetch: f as unknown as typeof fetch })).rejects.toThrow(/HTTP 502/);
  });
});
