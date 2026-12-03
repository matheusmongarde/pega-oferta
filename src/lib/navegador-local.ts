import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

/** Chromium incluído na imagem Playwright, verificando que o usuário do app pode executá-lo. */
export function localizarChromiumPlaywright(): string {
  const executavel = chromium.executablePath();
  try {
    fs.accessSync(executavel, fs.constants.X_OK);
    return executavel;
  } catch {
    throw new Error("Chromium do Playwright indisponível para o usuário do aplicativo.");
  }
}

export function localizarNavegador(canalPreferido?: string): string {
  if (process.env.PEGA_DOCKER === "1" && !canalPreferido) {
    return localizarChromiumPlaywright();
  }
  const canais = canalPreferido ? [canalPreferido] : ["chrome", "msedge"];
  const basesWindows = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA];
  const localizar = (canal: string) => {
    const edge = canal === "msedge";
    if (canal !== "chrome" && !edge) return [];
    if (process.platform === "win32") {
      const executavel = edge ? "msedge.exe" : "chrome.exe";
      const subpasta = edge ? "Microsoft/Edge/Application" : "Google/Chrome/Application";
      return [
        ...basesWindows.flatMap((base) => base ? [path.join(base, subpasta, executavel)] : []),
        ...(process.env.PATH || "").split(path.delimiter).filter(Boolean).map((base) => path.join(base, executavel)),
      ];
    }
    if (process.platform === "darwin") {
      const nome = edge ? "Microsoft Edge" : "Google Chrome";
      return [`/Applications/${nome}.app/Contents/MacOS/${nome}`];
    }
    return edge ? ["/usr/bin/microsoft-edge", "/opt/microsoft/msedge/msedge"]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"];
  };
  const executavel = canais.flatMap(localizar).find((arquivo) => fs.existsSync(arquivo));
  if (!executavel) throw new Error("Google Chrome ou Microsoft Edge não encontrado.");
  return executavel;
}
