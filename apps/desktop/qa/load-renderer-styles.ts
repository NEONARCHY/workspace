import rendererEntry from "../src/renderer/main.tsx?raw";

/** Use the renderer's CSS cascade without booting the workspace or its API clients. */
export async function loadRendererStyles() {
  const imports = [...rendererEntry.matchAll(/^import "(\.\/[^"]+\.css)";/gm)];
  if (!imports.length) throw new Error("No renderer CSS imports found");
  const base = new URL("../src/renderer/main.tsx", import.meta.url);
  await Promise.all(imports.map(([, file]) => new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL(file, base).href;
    link.dataset.rendererStyle = file;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error(`Could not load renderer CSS: ${file}`));
    document.head.append(link);
  })));
}
