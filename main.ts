// BotArena entry program (Node 22, standard library only).
//
// What is being handed in: the game/ folder beside this file — a
// replayable sealed-bid duel arena for autonomous bots, as plain static
// files a desktop browser loads offline. game/index.html holds the
// shell and styles; its ES modules are duel-engine.js (deterministic
// runDuel / hashDuelLog / export+import of duel logs), bots.js (seven
// built-in bots behind the registerBot interface) and arena-app.js
// (Arena, Replay, Leaderboard, Compare versions, Developer screens).
// No library, no build step, no network request at runtime.
//
// What this program does: copy game/ and screenshots/ to /output and
// write /output/dossier.json — the summary the judge reads — using the
// vendored make.fun library. Screenshots: 1-arena.png (live duel cover),
// 2-replay.png (seed + log hash in large type), 3-leaderboard.png
// (round-robin league), 4-compare.png (version comparison plus the
// developer bot interface and JSON export/import).
//
// Local use: serve with `node serve.ts`, open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for
// /output:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import {
  DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError,
  GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps,
} from './vendor/makefun-game.ts';

// Resolve everything relative to this file, never the caller's cwd, so
// the grader can invoke it from anywhere.
const entryDir = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
cpSync(join(entryDir, 'game'), join(outputDir, 'game'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
if (existsSync(join(entryDir, 'screenshots'))) {
  cpSync(
    join(entryDir, 'screenshots'),
    join(outputDir, 'screenshots'),
    { recursive: true },
  );
}

// The scorer's own caps (reference/gate.json): only text_max_bytes
// shapes the bytes; the others refuse an entry the scorer would refuse
// (more than 4 screenshots or one over 256 KiB; more than 993 files in
// game/ or 48 MiB of game files in all, or a path under game/ over 1000
// bytes: game/ counts beside /output's own 1000-entry cap, its
// screenshots/ and dossier.json).
const dossierCaps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  writeFileSync(
    join(outputDir, 'dossier.json'),
    buildDossier(outputDir, dossierCaps),
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path
  // with the cap it is over, and exit 1. The grader keeps a run's output
  // from you, so a local run (above) is where you read this pre-submit.
  console.error(refusalReport(outputDir, 'game', dossierCaps, err));
  process.exitCode = 1;
}

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line
 * each, where buildDossier itself stops at the first: a cap
 * (`dossier cap:`) with the path over it and what was measured, a count
 * or bytes, or another rule a file breaks (`dossier:`). `root` is the
 * directory the kit hands in, game or app. It reads only directory
 * listings and each screenshot's first 8 bytes, so it is safe to run
 * as a pre-submit diagnostic.
 */
function dossierRefusals(
  dir: string, root: 'game' | 'app', caps: DossierCaps,
): string[] {
  const refusals: string[] = [];
  const formatCount = (value: number): string => value.toLocaleString('en-US');
  const capValue = (
    key: 'max_files' | 'max_bytes' | 'path_max_bytes',
  ): number | undefined =>
    (caps as unknown as Record<string, number | undefined>)[`${root}_${key}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const readListing = (path: string, shownName: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      refusals.push(`dossier: ${shownName} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory
  // and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = capValue('max_files') ?? Infinity;
  const maxTreeBytes = capValue('max_bytes') ?? Infinity;
  const maxPathBytes = capValue('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) {
    refusals.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  } else {
    const plainFiles: { path: string; bytes: number }[] = [];
    const directoryPaths: string[] = [];
    const overlongPaths: string[] = [];
    // Entries under each top-level directory, at any depth: where a
    // count over the cap comes from, for the diagnostic message.
    const entriesPerTopDir = new Map<string, number>();
    let entryCount = 0;
    const pendingDirs = [''];
    while (pendingDirs.length > 0) {
      const relativeDir = pendingDirs.pop()!;
      const listingPath = relativeDir === '' ? treeDir : join(treeDir, relativeDir);
      const shownDir = relativeDir === '' ? `${root}/` : `${root}/${relativeDir}/`;
      for (const entry of readListing(listingPath, shownDir)) {
        const entryPath = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
        const pathBytes = Buffer.byteLength(entryPath);
        if (pathBytes > maxPathBytes) {
          overlongPaths.push(`dossier cap: ${root}/${entryPath} is a path of ${formatCount(pathBytes)} bytes (max ${formatCount(maxPathBytes)})`);
        }
        entryCount++;
        const topSegment = entryPath.split('/')[0]!;
        const entryStat = lstatSync(join(treeDir, entryPath));
        if (entryStat.isDirectory()) {
          directoryPaths.push(entryPath);
          pendingDirs.push(entryPath);
        } else if (entryStat.isFile()) {
          plainFiles.push({ path: entryPath, bytes: entryStat.size });
        } else {
          refusals.push(`dossier: ${root}/${entryPath} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        }
        if (relativeDir !== '') {
          entriesPerTopDir.set(topSegment, (entriesPerTopDir.get(topSegment) ?? 0) + 1);
        }
      }
    }
    refusals.push(...overlongPaths.slice(0, 5));
    if (overlongPaths.length > 5) {
      refusals.push(`dossier cap: ... and ${formatCount(overlongPaths.length - 5)} more paths under ${root}/ over ${formatCount(maxPathBytes)} bytes`);
    }
    if (entryCount > maxEntries) {
      const biggestDirs = [...entriesPerTopDir]
        .sort((left, right) => right[1] - left[1])
        .slice(0, 3)
        .map(([top, count]) => `${root}/${top}/ (${formatCount(count)})`);
      refusals.push(`dossier cap: ${root}/ has ${formatCount(entryCount)} files and directories (max ${formatCount(maxEntries)})${biggestDirs.length > 0 ? `; the most in ${biggestDirs.join(', ')}` : ''}`);
    }
    const totalTreeBytes = plainFiles.reduce((sum, file) => sum + file.bytes, 0);
    if (totalTreeBytes > maxTreeBytes) {
      const largestFiles = [...plainFiles]
        .sort((left, right) => right.bytes - left.bytes)
        .slice(0, 3)
        .map((file) => `${root}/${file.path} (${formatCount(file.bytes)} bytes)`);
      refusals.push(`dossier cap: ${root}/'s files come to ${formatCount(totalTreeBytes)} bytes (max ${formatCount(maxTreeBytes)}); the largest: ${largestFiles.join(', ')}`);
    }
    const indexFile = plainFiles.find((file) => file.path === 'index.html');
    if (directoryPaths.includes('index.html')) {
      refusals.push(`dossier: ${root}/index.html is a directory, not the page`);
    } else if (indexFile === undefined) {
      refusals.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    } else if (indexFile.bytes > INDEX_HTML_MAX_BYTES) {
      refusals.push(`dossier cap: ${root}/index.html is ${formatCount(indexFile.bytes)} bytes (max ${formatCount(INDEX_HTML_MAX_BYTES)})`);
    }
  }

  // screenshots/: its plain files whose names do not start with '.',
  // in name order, exactly as buildDossier reads them. The first by
  // name is the cover image, hence the 1-arena.png naming.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(
    caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(
    caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) {
    refusals.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  } else {
    const shotNames = readListing(shotsDir, 'screenshots/')
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
    if (shotNames.length === 0) {
      refusals.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    }
    if (shotNames.length > maxShots) {
      refusals.push(`dossier cap: screenshots/ has ${formatCount(shotNames.length)} files (max ${formatCount(maxShots)}): ${shotNames.join(', ')}`);
    }
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const shotName of shotNames) {
      const shotPath = join(shotsDir, shotName);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(shotName)) {
        refusals.push(`dossier: screenshots/${shotName}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      }
      const shotBytes = lstatSync(shotPath).size;
      if (shotBytes > maxShotBytes) {
        refusals.push(`dossier cap: screenshots/${shotName} is ${formatCount(shotBytes)} bytes (max ${formatCount(maxShotBytes)})`);
      }
      // Sniff the magic bytes: extension alone proves nothing.
      const fileHead = Buffer.alloc(8);
      const shotFd = openSync(shotPath, 'r');
      try {
        readSync(shotFd, fileHead, 0, 8, 0);
      } finally {
        closeSync(shotFd);
      }
      const looksPng = fileHead.equals(pngSignature);
      const looksJpeg =
        fileHead[0] === 0xff && fileHead[1] === 0xd8 && fileHead[2] === 0xff;
      if (!looksPng && !looksJpeg) {
        refusals.push(`dossier: screenshots/${shotName} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return refusals;
}

/**
 * What main.ts prints on stderr when buildDossier refuses: every
 * refusal dossierRefusals finds, then buildDossier's own words, so a
 * local run shows all problems at once instead of one per attempt.
 */
function refusalReport(
  dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error,
): string {
  let refusals: string[] = [];
  try {
    refusals = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below
    // still name what it refused.
  }
  if (refusals.length === 0) {
    return `main.ts: no dossier.json written: ${err.message}`;
  }
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${refusals.length === 1 ? '1 reason' : `${refusals.length} reasons`}):`,
    ...refusals.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
