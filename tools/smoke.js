// Runs the smoke journeys against the built app in real Electron (modelled on DabbleCAD's
// tools/test.js). Linux without a display runs under xvfb-run; software rendering keeps
// headless machines happy. Usage: npm run test:smoke  (builds first)
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const electron = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'electrocad-shots-'));
const suites = process.argv.slice(2).filter((a) => !a.startsWith('--'));
// Suites joined with '+' run one after another on the same app data (to test restarts).
const list = suites.length ? suites : ['smoke-boot.js', 'smoke-store.js+smoke-store-restart.js', 'smoke-themes.js+smoke-themes-restart.js', 'smoke-place.js', 'smoke-wire.js+smoke-wire-restart.js', 'smoke-fields.js', 'smoke-select.js', 'smoke-inspector.js', 'smoke-labels.js+smoke-labels-restart.js', 'smoke-pinned.js+smoke-pinned-restart.js', 'smoke-units.js', 'smoke-erc.js', 'smoke-picker.js', 'smoke-library.js+smoke-library-restart.js', 'smoke-markup.js+smoke-markup-restart.js', 'smoke-print.js', 'smoke-board.js+smoke-board-restart.js', 'smoke-annotate.js', 'smoke-footprints.js', 'smoke-probe.js', 'smoke-fpeditor.js+smoke-fpeditor-restart.js', 'smoke-route.js', 'smoke-walkaround.js+smoke-walkaround-restart.js', 'smoke-vias.js', 'smoke-zones.js+smoke-zones-restart.js', 'smoke-setup.js', 'smoke-drc.js', 'smoke-strips.js', 'smoke-fab.js', 'smoke-eagle.js+smoke-eagle-restart.js', 'smoke-eagleboard.js', 'smoke-gerber.js', 'smoke-overlap.js', 'smoke-textfont.js', 'smoke-boarddraw.js', 'smoke-labellook.js', 'smoke-sheetrefs.js', 'smoke-fptexts.js', 'smoke-drcscroll.js', 'smoke-copperorder.js', 'smoke-pinmarks.js', 'smoke-bus.js', 'smoke-drcapprove.js', 'smoke-boardonly.js', 'smoke-shove.js', 'smoke-dragtrack.js', 'smoke-routeends.js', 'smoke-freehand.js', 'smoke-arcs.js', 'smoke-arcroute.js', 'smoke-boxselect.js', 'smoke-optimise.js', 'smoke-fpmodel.js+smoke-fpmodel-restart.js', 'smoke-holes.js', 'smoke-board3d.js', 'smoke-aimodel.js', 'smoke-render3d.js', 'smoke-dabble.js', 'smoke-libfiles.js', 'smoke-wizard.js', 'smoke-updates.js', 'smoke-ai.js'];

// the AI chat suite (#129) talks to a fake OpenAI-compatible server instead of being offline
let fakeAi = null, fakeAiUrl = null;
if (list.some((g) => g.split('+').includes('smoke-ai.js'))) {
  const file = path.join(shots, 'fake-ai.txt');
  fakeAi = spawn(process.execPath, [path.join(__dirname, 'fakeai.js'), file], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 50)']);
  fakeAiUrl = fs.readFileSync(file, 'utf8').trim();
}

let failed = false;
const runs = [];
for (const group of list) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'electrocad-userdata-'));
  for (const suite of group.split('+')) runs.push({ suite, userData });
}
for (const { suite, userData } of runs) {
  const network = suite === 'smoke-ai.js' ? ['--fake-ai=' + fakeAiUrl] : ['--offline'];
  console.log(`\n=== ${suite} (${suite === 'smoke-ai.js' ? 'fake AI server' : 'offline'}) ===`);
  const args = [root, '--smoke=' + path.join(__dirname, suite), '--shot=' + path.join(shots, suite.replace(/\.js$/, '.png')), '--software', ...network, '--user-data=' + userData];
  // Chromium refuses to run as root without --no-sandbox (CI containers often run as root).
  if (process.platform === 'linux' && process.getuid && process.getuid() === 0) args.push('--no-sandbox');
  let cmd = electron, cmdArgs = args;
  if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', electron, ...args]; }
  const result = spawnSync(cmd, cmdArgs, { cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  const out = (result.stdout || '') + (result.stderr || '');
  const line = out.split(/\r?\n/).find((t) => t.startsWith('[smoke result] '));
  process.stdout.write(out.split(/\r?\n/).filter((t) => t.startsWith('[smoke') || t.startsWith('[renderer:3]') || t.startsWith('[renderer gone')).join('\n') + '\n');
  if (result.error || result.status !== 0 || !line) {
    failed = true;
    console.error(`${suite} FAILED (status ${result.status}${result.error ? ', ' + result.error.message : ''})`);
    if (!line) console.error(out.slice(-3000));
  } else console.log(`${suite} passed`);
}
if (fakeAi) fakeAi.kill();
console.log('\nScreenshots in', shots);
process.exit(failed ? 1 : 0);
