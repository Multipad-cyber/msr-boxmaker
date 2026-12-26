import { APP_NAME, VERSION } from "./version";

/** Hands an SVG to the browser as a file to download, noting in it which version made it. */
export function saveSvg(svg: string, name: string): void {
  const noted = svg.replace(/<svg[^>]*>/, (open) => `${open}\n  <!-- ${APP_NAME} ${VERSION} -->`);
  save(noted, "image/svg+xml", name);
}

/** The same for a LightBurn project. */
export function saveLightBurn(xml: string, name: string): void {
  save(xml.replace(/<LightBurnProject[^>]*>/, (open) => `${open}\n<!-- ${APP_NAME} ${VERSION} -->`), "application/xml", name);
}

function save(text: string, type: string, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
