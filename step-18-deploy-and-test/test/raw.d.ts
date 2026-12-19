// Vite turns `import text from "./file.sql?raw"` into the file's contents as a string.
// The Worker test runner bundles it; this declaration tells tsc about that import form.
declare module "*?raw" {
  const content: string;
  export default content;
}
