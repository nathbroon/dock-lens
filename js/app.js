/* Dock Lens — application logic.
   Copyright (c) 2026 Nathan Brown, Croftware. */

import * as chem from './chem.js?v=b9';
import * as prep from './prep.js?v=b9';
import { dock, engineReady, ENGINE } from './dock.js?v=b9';
import { Scene, INTERACTION_STYLE } from './viewer.js?v=b9';

const $ = (s) => document.querySelector(s);
const el = (s) => document.getElementById(s);

const state = {
  pdbId: null,
  meta: null,
  atoms: null,
  sites: [],
  site: null,
  receptorPDBQT: null,
  receptorAtoms: null,
  receptorPDB: null,
  box: null,
  ligand: null,       // { pdbqt, smiles, formula, mw, source }
  poses: [],
  poseIndex: 0,
  mode: null,         // 'drawn' | 'redock'
  run: null,          // the docking run in flight, so it can be stopped
  timer: null,
  reference: null,    // crystal ligand atoms
  scene: null,
  busy: false,
};

/* --------------------------------------------------------------- chrome */

function toast(msg, isError = false, ms = 3200) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.toggle('err', isError);
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

function showPanel(name) {
  for (const p of document.querySelectorAll('.panel')) p.classList.add('hidden');
  el('panel-' + name).classList.remove('hidden');
  for (const b of document.querySelectorAll('.tabbar button')) b.classList.toggle('on', b.dataset.panel === name);
  if (name === 'view' && state.scene) setTimeout(() => state.scene.resize(), 50);
  if (name === 'draw') setTimeout(resizeSketcher, 60);
  if (name === 'dock') renderDockSummary();
}

function markDone(name) {
  const b = document.querySelector(`.tabbar button[data-panel="${name}"]`);
  if (b) b.classList.add('done');
}

document.querySelectorAll('.tabbar button').forEach((b) => {
  b.addEventListener('click', () => showPanel(b.dataset.panel));
});
el('aboutBtn').addEventListener('click', () => el('about').classList.remove('hidden'));
el('aboutClose').addEventListener('click', () => el('about').classList.add('hidden'));

const yieldToUI = () => new Promise((r) => setTimeout(r, 16));

/* --------------------------------------------------------------- target */

document.querySelectorAll('#suggestions .chip').forEach((c) => {
  c.addEventListener('click', () => {
    el('pdbCode').value = c.dataset.pdb;
    prepareTarget();
  });
});
el('prepareBtn').addEventListener('click', () => prepareTarget());
el('pdbCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') prepareTarget(); });

async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).hostname}`);
  return r.text();
}

let stage = '';

/** Enough detail to work out what went wrong on a device you can't inspect. */
function diagnostics(e, code) {
  const lines = [
    `${code} · stage: ${stage}`,
    `atoms parsed: ${state.atoms ? state.atoms.length : '—'}, sites: ${state.sites ? state.sites.length : '—'}`,
    `isolated: ${self.crossOriginIsolated}, SAB: ${typeof SharedArrayBuffer}, cores: ${navigator.hardwareConcurrency || '?'}`,
    navigator.userAgent,
  ];
  if (e && e.stack) lines.push(String(e.stack).split('\n').slice(0, 4).join('\n'));
  return lines.join('\n');
}

async function prepareTarget() {
  if (state.busy) return;
  const code = el('pdbCode').value.trim().toUpperCase();
  if (!/^[0-9A-Z]{4}$/.test(code)) { toast('A PDB code is four characters, e.g. 3PTB', true); return; }

  state.busy = true;
  const btn = el('prepareBtn');
  btn.disabled = true;
  const out = el('targetResult');
  out.classList.remove('hidden');
  out.innerHTML = '<div class="status"><span class="spinner"></span>Fetching ' + code + ' from RCSB…</div>';

  try {
    stage = 'downloading the structure';
    const [pdbText, meta] = await Promise.all([
      fetchText(`https://files.rcsb.org/download/${code}.pdb`),
      fetch(`https://data.rcsb.org/rest/v1/core/entry/${code}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);

    state.pdbId = code;
    state.meta = meta;
    stage = 'reading the atom records';
    state.atoms = chem.parsePDB(pdbText);
    if (!state.atoms.length) throw new Error('No atom records were found in that entry');

    stage = 'finding the ligand sites';
    state.sites = chem.candidateSites(state.atoms);
    if (!state.sites.length) {
      out.innerHTML = `<div class="status err">${code} has no bound ligand big enough to define a
        site automatically. Dock Lens needs a co-crystallised ligand to place the box.</div>`;
      return;
    }
    await selectSite(state.sites[0].key, out);
    markDone('target');
  } catch (e) {
    out.innerHTML = `<div class="status err">Failed while ${escapeHTML(stage)}:<br>
      ${escapeHTML(e && e.message || String(e))}</div>
      <pre class="log">${escapeHTML(diagnostics(e, code))}</pre>`;
  } finally {
    state.busy = false;
    btn.disabled = false;
  }
}

async function selectSite(key, out = el('targetResult')) {
  out.innerHTML = '<div class="status"><span class="spinner"></span>Preparing the receptor…</div>';
  await yieldToUI();

  stage = 'cleaning up the receptor';
  const p = chem.prepareReceptor(state.atoms, key);
  state.site = p.site;
  state.receptorAtoms = p.receptorAtoms;
  state.box = p.site.box;
  state.reference = p.site.heavyAtoms;

  state.receptorPDB = chem.writePDB(p.receptorAtoms);   // whole protein, for the viewer
  stage = 'adding hydrogens and charges (Open Babel)';
  const residues = chem.groupResidues(p.dockingAtoms);
  const centre = { x: state.box.center_x, y: state.box.center_y, z: state.box.center_z };
  const { pdbqt, failed } = await prep.prepareReceptorPDBQT(residues, {
    centre,
    onProgress: (done, total) => {
      out.innerHTML = `<div class="status"><span class="spinner"></span>Preparing the site:
        fragment ${done} of ${total}…</div>`;
    },
  });
  if (failed.length) toast(`${failed.length} receptor fragment${failed.length > 1 ? 's' : ''} could not be prepared`, true);
  stage = 'reading the prepared receptor';
  state.receptorPDBQT = pdbqt;
  state.receptorPDBQTAtoms = chem.parsePDBQT(pdbqt)[0]?.atoms || [];

  const m = state.meta;
  const title = m?.struct?.title || '';
  const res = m?.rcsb_entry_info?.resolution_combined?.[0];
  const method = m?.exptl?.[0]?.method;

  out.innerHTML = `
    <div class="summary">
      <div><b>${state.pdbId}</b> ${res ? `· ${res.toFixed(2)} Å` : ''} ${method ? `· ${escapeHTML(method.toLowerCase())}` : ''}</div>
      ${title ? `<div class="k">${escapeHTML(title)}</div>` : ''}
      <div class="k">Receptor: ${p.nResidues} residues, chain${p.chains.length > 1 ? 's' : ''} ${p.chains.join(' ')};
        ${state.receptorPDBQTAtoms.length} atoms around the site go to the engine</div>
      <div class="k">Box: ${state.box.size_x} × ${state.box.size_y} × ${state.box.size_z} Å
        centred on the bound ligand</div>
    </div>
    ${p.site.contacts < 10 ? `<div class="status err">Only ${p.site.contacts} protein contacts around
      ${p.site.resName} — this looks like a surface or lattice site rather than a real pocket.
      Pick another site below if there is one.</div>` : ''}
    <label class="field-label">Site (from the co-crystallised ligands)</label>
    <div class="site-list">
      ${state.sites.map((s) => `
        <div class="site ${s.key === p.site.key ? 'on' : ''}" data-key="${s.key}">
          <span class="code">${s.resName}</span>
          <span class="meta">chain ${s.chain} · ${s.resSeq} · ${s.nHeavy} heavy atoms · ${s.contacts} contacts</span>
        </div>`).join('')}
    </div>`;

  out.querySelectorAll('.site').forEach((d) => {
    d.addEventListener('click', () => {
      if (state.busy) return;
      selectSite(d.dataset.key).catch((e) => {
        out.innerHTML = `<div class="status err">Failed while ${escapeHTML(stage)}:<br>
          ${escapeHTML(e && e.message || String(e))}</div>
          <pre class="log">${escapeHTML(diagnostics(e, state.pdbId || ''))}</pre>`;
      });
    });
  });

  el('redockBtn').textContent = `Redock ${p.site.resName} (coordinates stripped)`;
  renderDockSummary();
}

/* ---------------------------------------------------------------- draw */

let jsme = null;
let jsmeLoaded = false;

window.jsmeOnLoad = () => { jsmeLoaded = true; createSketcher(); };

/** JSME needs real pixel dimensions, so it is created once the panel is on
 *  screen and resized whenever the window is. */
function createSketcher() {
  if (jsme || !jsmeLoaded) return;
  const box = el('sketcher');
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;                       // still hidden, try again later
  jsme = new window.JSApplet.JSME('sketcher', w + 'px', h + 'px', {
    options: 'newlook,star,noquery,nocanonize,useopenchemlib',
  });
  jsme.setCallBack('AfterStructureModified', () => {
    const smi = jsme.smiles();
    if (smi) el('smilesInput').value = smi;
  });
  const pending = el('smilesInput').value.trim();
  if (pending) { try { jsme.readGenericMolecularInput(pending); } catch (e) { /* ignore */ } }
}

function resizeSketcher() {
  if (!jsme) { createSketcher(); return; }
  const box = el('sketcher');
  if (box.clientWidth && jsme.setSize) {
    try { jsme.setSize(box.clientWidth + 'px', box.clientHeight + 'px'); } catch (e) { /* ignore */ }
  }
}

el('smilesToSketch').addEventListener('click', () => {
  const smi = el('smilesInput').value.trim();
  if (!smi) return;
  if (jsme) { try { jsme.readGenericMolecularInput(smi); } catch (e) { toast('That SMILES could not be drawn', true); } }
});

el('useDrawingBtn').addEventListener('click', () => buildLigand());

async function buildLigand() {
  if (state.busy) return;
  const status = el('ligandResult');
  let input = null; let format = 'smi';
  const smi = (jsme && jsme.smiles()) || el('smilesInput').value.trim();
  if (!smi) { status.className = 'status err'; status.textContent = 'Draw something first, or paste a SMILES.'; return; }
  input = smi;

  state.busy = true;
  el('useDrawingBtn').disabled = true;
  status.className = 'status';
  status.innerHTML = '<span class="spinner"></span>Protonating at pH 7.4 and generating a 3D conformer…';
  await yieldToUI();

  try {
    stage = 'building the 3D conformer';
    const lig = await prep.prepareLigand(input, format);
    const torsions = (lig.pdbqt.match(/^BRANCH/gm) || []).length;
    state.ligand = { ...lig, source: 'drawn', torsions };
    state.mode = 'drawn';
    status.className = 'status ok';
    status.innerHTML = `Ready: ${lig.formula}, MW ${lig.mw.toFixed(1)}, ${torsions} rotatable branch${torsions === 1 ? '' : 'es'}.`;
    markDone('draw');
    renderDockSummary();
    toast('3D ligand built — on to Dock');
  } catch (e) {
    status.className = 'status err';
    status.innerHTML = `${escapeHTML(e.message || String(e))}
      <pre class="log">${escapeHTML(diagnostics(e, state.pdbId || ''))}</pre>`;
  } finally {
    state.busy = false;
    el('useDrawingBtn').disabled = false;
  }
}

/* ---------------------------------------------------------------- dock */

el('exhaust').addEventListener('input', (e) => { el('exhaustVal').textContent = e.target.value; });
el('modes').addEventListener('input', (e) => { el('modesVal').textContent = e.target.value; });
el('dockBtn').addEventListener('click', () => runDock('drawn'));
el('redockBtn').addEventListener('click', () => runDock('redock'));

/**
 * Warn before a search that will take a long time.
 *
 * Vina's cost climbs steeply with rotatable bonds and with the volume it has to
 * cover, and the search blocks the page while it runs, so the screen sits still
 * until it finishes. Imatinib in a 12,000 Å3 box ran for over 25 minutes on a
 * slow two-core machine; it is only fair to say so before someone starts.
 */
function renderCostWarning() {
  const w = el('costWarning');
  if (!w) return;
  if (!state.box) { w.textContent = ''; return; }
  const volume = state.box.size_x * state.box.size_y * state.box.size_z;
  const torsions = state.ligand ? state.ligand.torsions : null;
  const heavy = state.mode === 'redock' && state.site ? state.site.nHeavy : null;
  const big = volume > 8000 || (torsions !== null && torsions >= 6) || (heavy !== null && heavy >= 33);
  if (big) {
    w.className = 'status err';
    w.innerHTML = `Large, flexible ligand in a ${Math.round(volume / 1000)},000 Å&sup3; box.
      This search can run for many minutes and the screen stays still while it does.
      Try exhaustiveness 2–4 first.`;
  } else {
    w.className = 'status';
    w.textContent = '';
  }
}

function renderDockSummary() {
  const s = el('dockSummary');
  if (!s) return;
  const parts = [];
  parts.push(state.pdbId
    ? `<div><span class="k">Target</span> <b>${state.pdbId}</b> · site ${state.site?.resName || '—'} · box ${state.box ? `${state.box.size_x}×${state.box.size_y}×${state.box.size_z} Å` : '—'}</div>`
    : '<div class="k">No target prepared yet.</div>');
  parts.push(state.ligand
    ? `<div><span class="k">Ligand</span> <b>${state.ligand.formula}</b> · MW ${state.ligand.mw.toFixed(1)} · ${state.ligand.torsions} branches</div>`
    : '<div class="k">No ligand built yet.</div>');
  parts.push(`<div><span class="k">Engine</span> ${ENGINE}${engineReady() ? '' : ' — <b style="color:#fbbf24">threads unavailable, reload the page</b>'}</div>`);
  s.innerHTML = parts.join('');
  el('dockBtn').disabled = !(state.pdbId && state.ligand);
  el('redockBtn').disabled = !state.pdbId;
  renderCostWarning();
}

async function runDock(mode) {
  if (state.busy) return;
  if (!state.receptorPDBQT) { toast('Prepare a target first', true); showPanel('target'); return; }

  const log = el('dockLog');
  log.classList.remove('hidden');
  log.textContent = '';
  const say = (t) => { log.textContent += t + '\n'; log.scrollTop = log.scrollHeight; };

  state.busy = true;
  el('dockBtn').disabled = true;
  el('redockBtn').disabled = true;

  try {
    let ligandPDBQT;
    if (mode === 'redock' && !state.site) {
      throw new Error('There is no co-crystallised ligand in this entry to redock');
    }
    if (mode === 'redock') {
      say(`Rebuilding ${state.site.resName} from its chemistry alone.`);
      stage = 'resolving the ligand chemistry';
      const smiles = await nativeLigandSmiles(say);
      say(`SMILES: ${smiles}`);
      say('All 3D coordinates discarded — generating a fresh conformer.');
      await yieldToUI();
      stage = 'building the 3D conformer';
      const lig = await prep.prepareLigand(smiles, 'smi');
      say(`Conformer built with ${lig.forcefield}.`);
      ligandPDBQT = lig.pdbqt;
      state.ligand = { ...lig, source: 'redock', torsions: (lig.pdbqt.match(/^BRANCH/gm) || []).length };
    } else {
      if (!state.ligand) { toast('Build a ligand first', true); showPanel('draw'); return; }
      ligandPDBQT = state.ligand.pdbqt;
      say(`Docking the drawn structure: ${state.ligand.smiles}`);
    }
    state.mode = mode;

    const exhaustiveness = parseInt(el('exhaust').value, 10);
    const numModes = parseInt(el('modes').value, 10);
    say(`Vina: exhaustiveness ${exhaustiveness}, ${numModes} poses, box ${state.box.size_x}×${state.box.size_y}×${state.box.size_z} Å.`);
    say('Searching — the page cannot redraw until this finishes.');
    stage = 'docking';
    await yieldToUI();

    const progress = el('dockProgress');
    const bar = el('progressBar');
    const label = el('progressLabel');
    progress.classList.remove('hidden');
    bar.style.width = '0%';
    bar.classList.add('indeterminate');
    label.textContent = 'Searching… 0:00';
    const t0 = Date.now();
    const timer = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      const mm = Math.floor(s / 60);
      label.textContent = `Searching… ${mm}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    state.timer = timer;

    const run = dock({
      receptorPDBQT: state.receptorPDBQT,
      ligandPDBQT,
      box: state.box,
      exhaustiveness,
      numModes,
      onLog: (t) => { if (t.trim() && !/^[*|\s%0-9-]+$/.test(t)) say(t); },
      onProgress: (pct) => {
        bar.classList.remove('indeterminate');
        bar.style.width = pct + '%';
      },
    });
    state.run = run;
    if (!run.inWorker) label.textContent = 'Searching (in the page)…';

    el('cancelBtn').onclick = () => run.cancel();

    const res = await run.promise;
    clearInterval(timer);
    state.run = null;
    progress.classList.add('hidden');

    const poses = chem.parsePDBQT(res.pdbqt).filter((m) => m.atoms.length);
    if (!poses.length) throw new Error('Vina returned no poses. Try a larger box or a smaller ligand.');
    state.poses = poses;
    state.poseIndex = 0;
    say(`Done in ${res.seconds.toFixed(1)} s — ${poses.length} poses, best ${poses[0].score.toFixed(2)} kcal/mol.`);

    markDone('dock');
    buildScene();
    showPanel('view');
  } catch (e) {
    el('dockProgress').classList.add('hidden');
    state.run = null;
    if (e && e.cancelled) {
      say('Stopped. Nothing was lost — the target and ligand are still prepared.');
    } else {
      say('Error while ' + stage + ': ' + (e.message || String(e)));
      say(diagnostics(e, state.pdbId || ''));
      toast(e.message || 'Docking failed', true, 5000);
    }
  } finally {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    state.busy = false;
    renderDockSummary();
  }
}

/** The crystal ligand as chemistry only — topology from the chemical component
 *  definition where possible, perceived from geometry otherwise. */
async function nativeLigandSmiles(say = () => {}) {
  const code = state.site.resName;
  try {
    const sdf = await fetchText(`https://files.rcsb.org/ligands/download/${code}_ideal.sdf`);
    const smiles = await prep.topologyOnlySmiles(sdf, 'sdf');
    say(`Chemistry from the ${code} component definition.`);
    return smiles;
  } catch (e) {
    say(`No component definition for ${code} (${e.message || e}); perceiving bonds from the crystal geometry instead.`);
    const pdb = chem.writePDB(state.site.atoms.map((a) => ({ ...a, het: true })));
    return prep.topologyOnlySmiles(pdb, 'pdb');
  }
}

/* ---------------------------------------------------------------- view */

function buildScene() {
  if (!state.scene) state.scene = new Scene(el('viewport'));
  const sc = state.scene;
  sc.clear();
  sc.setReceptor(state.receptorPDB);
  sc.setReference(state.reference && state.reference.length
    ? chem.writePDB(state.reference.map((a) => ({ ...a, het: true })))
    : null);
  sc.focus({ x: state.box.center_x, y: state.box.center_y, z: state.box.center_z });
  showPose(0);
  renderPoseStrip();
}

function showPose(i) {
  const sc = state.scene;
  const pose = state.poses[i];
  if (!pose) return;
  state.poseIndex = i;
  sc.setPose(chem.pdbqtAtomsToPDB(pose.atoms));
  const inter = chem.annotateResidues(
    chem.perceiveInteractions(pose.atoms, state.receptorPDBQTAtoms),
    state.receptorAtoms
  );
  sc.setInteractions(inter);
  sc.render();
  sc.zoomToPose();
  renderInteractions(inter, pose);
  renderPoseStrip();
}

function renderPoseStrip() {
  const strip = el('poseStrip');
  strip.innerHTML = state.poses.map((p, i) => `
    <button data-i="${i}" class="${i === state.poseIndex ? 'on' : ''}">
      <b>${i + 1}</b> · ${p.score.toFixed(1)}
    </button>`).join('');
  strip.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => showPose(parseInt(b.dataset.i, 10)));
  });
}

function renderInteractions(list, pose) {
  const box = el('interactionList');
  const rows = [];

  rows.push(`<div class="ia"><span class="res">Affinity</span>
    <span class="d">${pose.score.toFixed(2)} kcal/mol</span></div>`);

  if (state.reference && state.reference.length) {
    const r = chem.bestMatchRMSD(pose.atoms, state.reference);
    if (r) {
      const good = r.rmsd <= 2.0;
      rows.push(`<div class="ia"><span class="res">RMSD to crystal pose</span>
        <span class="d" style="color:${good ? 'var(--ok)' : 'var(--warn)'}">${r.rmsd.toFixed(2)} Å</span></div>`);
    }
  }

  if (!list.length) {
    rows.push('<div class="ia empty">No close contacts perceived.</div>');
  } else {
    for (const it of list) {
      const st = INTERACTION_STYLE[it.type];
      rows.push(`<div class="ia">
        <span class="dot" style="background:#${st.color.slice(2)}"></span>
        <span class="res">${it.rec.resName}${it.rec.resSeq}<span class="k"> ${it.rec.chain}</span></span>
        <span class="k">${st.label}</span>
        <span class="d">${it.d.toFixed(2)} Å</span>
      </div>`);
    }
  }
  box.innerHTML = rows.join('');
}

document.querySelectorAll('#repSeg button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#repSeg button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    if (state.scene) { state.scene.state.receptor = b.dataset.rep; state.scene.render(); }
  });
});

const bindToggle = (id, key) => el(id).addEventListener('change', (e) => {
  if (!state.scene) return;
  if (key === 'spin') { state.scene.toggleSpin(e.target.checked); return; }
  state.scene.state[key] = e.target.checked;
  state.scene.render();
});
bindToggle('tglPocket', 'pocket');
bindToggle('tglRef', 'reference');
bindToggle('tglInter', 'interactions');
bindToggle('tglH', 'hydrogens');
bindToggle('tglSpin', 'spin');

window.addEventListener('resize', () => {
  if (state.scene) state.scene.resize();
  if (!el('panel-draw').classList.contains('hidden')) resizeSketcher();
});

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Anything that escapes a handler still has to reach the person holding the phone.
window.addEventListener('unhandledrejection', (ev) => {
  const e = ev.reason;
  toast(`${stage ? stage + ': ' : ''}${(e && e.message) || String(e)}`, true, 8000);
});
window.addEventListener('error', (ev) => {
  if (ev.message) toast(`${stage ? stage + ': ' : ''}${ev.message}`, true, 8000);
});

renderDockSummary();
if (!engineReady()) {
  toast('Preparing the docking engine — if this is the first visit, reload once.', false, 5000);
}
