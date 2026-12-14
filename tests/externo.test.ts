import { describe, expect, it } from "vitest";
import { combinar, lerExterno, serializarExterno, type VeredictoExterno } from "../scripts/lib/externo";
import type { Resultado } from "../scripts/lib/types";

const agora = new Date("2026-12-14T11:41:00.000Z");

function veredito(resultados: Record<string, Resultado>, em = "2026-12-14T11:40:50.000Z"): VeredictoExterno {
  return { versao: 1, em, resultados };
}

describe("lerExterno", () => {
  it("lê um veredito válido (ida e volta pela serialização)", () => {
    const v = veredito({ "erp-app": { classe: "ok", ms: 321, http: 200 } });
    expect(lerExterno(serializarExterno(v), agora)).toEqual(v);
  });

  it("devolve null para vazio, ausente, JSON quebrado e versão desconhecida", () => {
    expect(lerExterno(undefined, agora)).toBeNull();
    expect(lerExterno("", agora)).toBeNull();
    expect(lerExterno("   ", agora)).toBeNull();
    expect(lerExterno("{quebrado", agora)).toBeNull();
    expect(lerExterno(JSON.stringify({ versao: 2, em: "2026-12-14T11:40:50Z", resultados: {} }), agora)).toBeNull();
    expect(lerExterno(JSON.stringify({ versao: 1, resultados: {} }), agora)).toBeNull();
    expect(lerExterno("[]", agora)).toBeNull();
  });

  it("ignora veredito velho (reexecução de um run antigo) e relógio muito à frente", () => {
    const velho = veredito({ a: { classe: "ok", ms: 1 } }, "2026-12-14T11:30:00.000Z");
    expect(lerExterno(serializarExterno(velho), agora)).toBeNull();
    const futuro = veredito({ a: { classe: "ok", ms: 1 } }, "2026-12-14T11:45:00.000Z");
    expect(lerExterno(serializarExterno(futuro), agora)).toBeNull();
    const poucosSegundosAFrente = veredito({ a: { classe: "ok", ms: 1 } }, "2026-12-14T11:41:20.000Z");
    expect(lerExterno(serializarExterno(poucosSegundosAFrente), agora)).not.toBeNull();
  });

  it("descarta entradas com classe inválida sem derrubar as boas e corta erro longo", () => {
    const texto = JSON.stringify({
      versao: 1,
      em: "2026-12-14T11:40:50.000Z",
      resultados: {
        bom: { classe: "ok", ms: 10 },
        ruim: { classe: "explodiu", ms: 10 },
        vazio: null,
        longo: { classe: "fora", ms: 0, erro: "x".repeat(500) },
      },
    });
    const v = lerExterno(texto, agora);
    expect(Object.keys(v?.resultados ?? {}).sort()).toEqual(["bom", "longo"]);
    expect(v?.resultados.longo?.erro).toHaveLength(200);
  });
});

describe("combinar (melhor de duas)", () => {
  const fora: Resultado = { classe: "fora", ms: 0, erro: "sem resposta em 8 s" };
  const ok: Resultado = { classe: "ok", ms: 420, http: 200 };
  const lento: Resultado = { classe: "degradado", ms: 6000, http: 200, erro: "resposta lenta (6000 ms)" };

  it("sem veredito externo, devolve os locais intactos", () => {
    const locais = { a: fora };
    const r = combinar(locais, null);
    expect(r.resultados).toEqual(locais);
    expect(r.correcoes).toEqual([]);
  });

  it("falha local + Worker alcançou: vale o do Worker e registra a correção", () => {
    const r = combinar({ a: fora, b: ok }, veredito({ a: ok, b: ok }));
    expect(r.resultados.a).toEqual(ok);
    expect(r.correcoes).toEqual([{ id: "a", local: "fora", externo: "ok" }]);
  });

  it("lentidão só local vira ok; fora vira degradado se o Worker viu lento", () => {
    const r = combinar({ a: lento, b: fora }, veredito({ a: ok, b: lento }));
    expect(r.resultados.a?.classe).toBe("ok");
    expect(r.resultados.b?.classe).toBe("degradado");
  });

  it("nunca piora: Worker vendo falha onde a sonda viu ok não abre nada", () => {
    const r = combinar({ a: ok, b: lento }, veredito({ a: fora, b: fora }));
    expect(r.resultados.a).toEqual(ok);
    expect(r.resultados.b).toEqual(lento);
    expect(r.correcoes).toEqual([]);
  });

  it("os dois falham: continua fora", () => {
    const r = combinar({ a: fora }, veredito({ a: { classe: "fora", ms: 0, erro: "HTTP 503" } }));
    expect(r.resultados.a).toEqual(fora);
    expect(r.correcoes).toEqual([]);
  });

  it("componente que o Worker não conhece fica com o resultado local", () => {
    const r = combinar({ novo: fora }, veredito({ outro: ok }));
    expect(r.resultados.novo).toEqual(fora);
  });
});
