import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rodar } from "../scripts/probe";
import { serializarExterno } from "../scripts/lib/externo";
import type { enviar } from "../scripts/lib/telegram";
import type { Config, Resultado } from "../scripts/lib/types";

const tempDirs: string[] = [];

function preparar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vitalstatus-externo-"));
  tempDirs.push(dir);
  const cfg: Config = {
    site: { nome: "S", url: "https://s.test", contato: "https://s.test", ajuda: "https://s.test", intervaloMin: 5 },
    padroes: { timeoutMs: 8000, latenciaMaxMs: 5000, falhasParaConfirmar: 2 },
    grupos: [
      {
        id: "erp",
        nome: "Vital ERP",
        componentes: [{ id: "erp-app", nome: "Aplicação", url: "https://gerencial.test/login", esperado: 200 }],
      },
    ],
  };
  const configPath = path.join(dir, "status.config.json");
  fs.writeFileSync(configPath, JSON.stringify(cfg));
  return {
    configPath,
    statePath: path.join(dir, "data", "state.json"),
    manutencoesDir: path.join(dir, "manutencoes"),
  };
}

afterEach(() => {
  delete process.env.VEREDICTO_EXTERNO;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const fora = async (): Promise<Record<string, Resultado>> => ({
  "erp-app": { classe: "fora", ms: 0, erro: "sem resposta em 8 s" },
});
const base = Date.parse("2026-12-14T11:40:00.000Z");

function veredito(classe: "ok" | "fora", emMs: number): string {
  return serializarExterno({
    versao: 1,
    em: new Date(emMs).toISOString(),
    resultados: { "erp-app": { classe, ms: 480, http: classe === "ok" ? 200 : undefined } },
  });
}

describe("probe com a segunda opinião do Worker", () => {
  it("a sonda não alcança, o Worker alcança: duas rodadas seguidas não abrem incidente nem avisam", async () => {
    const p = preparar();
    const enviarMsg = vi.fn<typeof enviar>().mockResolvedValue({ ok: true });
    const logs: string[] = [];

    for (const minutos of [0, 5]) {
      const agora = new Date(base + minutos * 60_000);
      const r = await rodar({
        ...p,
        agora,
        checar: fora,
        externo: veredito("ok", agora.getTime() - 10_000),
        enviarMsg,
        semTelegram: false,
        log: (l) => logs.push(l),
      });
      expect(r.eventos).toEqual([]);
      expect(r.estado.incidentes).toEqual([]);
      expect(r.estado.componentes["erp-app"]?.confirmado).toBe("ok");
      expect(r.estado.componentes["erp-app"]?.ultima?.classe).toBe("ok");
    }
    expect(enviarMsg).not.toHaveBeenCalled();
    expect(logs.some((l) => l.includes("[EXTERNO] erp-app") && l.includes("'fora'") && l.includes("'ok'"))).toBe(true);
  });

  it("os dois pontos falham: abre incidente na 2ª rodada, como antes", async () => {
    const p = preparar();
    let eventos = 0;
    for (const minutos of [0, 5]) {
      const agora = new Date(base + minutos * 60_000);
      const r = await rodar({
        ...p,
        agora,
        checar: fora,
        externo: veredito("fora", agora.getTime() - 10_000),
        semTelegram: true,
        log: () => {},
      });
      eventos += r.eventos.length;
    }
    expect(eventos).toBe(1);
  });

  it("veredito velho é ignorado e avisado no log: vale só a checagem local", async () => {
    const p = preparar();
    const logs: string[] = [];
    const agora = new Date(base);
    const r = await rodar({
      ...p,
      agora,
      checar: fora,
      externo: veredito("ok", agora.getTime() - 20 * 60_000),
      semTelegram: true,
      log: (l) => logs.push(l),
    });
    expect(r.resultados["erp-app"]?.classe).toBe("fora");
    expect(logs.some((l) => l.includes("[EXTERNO] veredito do Worker ignorado"))).toBe(true);
  });

  it("sem veredito (cron, push ou execução manual) nada muda e nada é logado sobre o Worker", async () => {
    const p = preparar();
    const logs: string[] = [];
    const r = await rodar({ ...p, agora: new Date(base), checar: fora, semTelegram: true, log: (l) => logs.push(l) });
    expect(r.resultados["erp-app"]?.classe).toBe("fora");
    expect(logs.some((l) => l.includes("[EXTERNO]"))).toBe(false);
  });

  it("lê o veredito da variável de ambiente VEREDICTO_EXTERNO quando não é injetado", async () => {
    const p = preparar();
    const agora = new Date();
    process.env.VEREDICTO_EXTERNO = veredito("ok", agora.getTime() - 5_000);
    const r = await rodar({ ...p, agora, checar: fora, semTelegram: true, log: () => {} });
    expect(r.resultados["erp-app"]?.classe).toBe("ok");
  });
});
