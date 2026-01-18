import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");

const buildOptions = {
  entryPoints: ["main.ts"],
  outfile: "main.js",
  platform: "browser",
  target: "es2020",
  format: "cjs",
  sourcemap: true,
  external: ["obsidian"],
  bundle: true,
  minify: false,
  logLevel: "info"
};

if (watch) {
  const ctx = await context(buildOptions);
  await ctx.watch();
  console.log("Watching for changes...");
} else {
  await build(buildOptions);
}
