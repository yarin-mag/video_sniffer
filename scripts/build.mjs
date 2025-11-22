import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const watch = args.includes("--watch");

const outdir = path.join(__dirname, "..", "dist");
const publicDir = path.join(__dirname, "..", "public");

if (!fs.existsSync(outdir)) {
  fs.mkdirSync(outdir, { recursive: true });
}

// helper: copy a folder recursively (public -> dist)
const copyFolderRecursiveSync = (src, dest) => {
  if (!fs.existsSync(src)) return;

  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyFolderRecursiveSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
};

// copy static files (everything from public/)
const copyStatic = () => {
  copyFolderRecursiveSync(publicDir, outdir);
  console.log("[build] Copied static files from public/ to dist/");
};

copyStatic();

const buildOptions = {
  bundle: true,
  sourcemap: true,
  minify: false,
  format: "iife",
  target: ["chrome120"],
  outdir,
  entryPoints: {
    background: path.join(__dirname, "..", "src", "background.ts"),
    popup: path.join(__dirname, "..", "src", "popup.ts"),
    options: path.join(__dirname, "..", "src", "options.ts")
  }
};

if (watch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log("[build] Watching...");
} else {
  await esbuild.build(buildOptions);
  console.log("[build] Built");
}
