// qrcode-generator 1.4.4 (MIT, Kazuhiko Arase) — vendored to avoid a lockfile change. Only what we use:
declare const qrcode: (typeNumber: number, level: "L" | "M" | "Q" | "H") => {
  addData(data: string): void; make(): void; createSvgTag(opts: { cellSize?: number; margin?: number; scalable?: boolean }): string;
};
export default qrcode;
