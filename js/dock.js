/* Dock Lens — runs AutoDock Vina 1.2.3 (Apache-2.0), compiled to WebAssembly by
   the Webina project (Jacob D. Durrant), entirely on the device.
   Copyright (c) 2026 Nathan Brown, Croftware. */

export const ENGINE = 'AutoDock Vina 1.2.3 (WebAssembly)';

/** True when the browser can run the multi-threaded WASM build. */
export function engineReady() {
  return typeof WebAssembly === 'object' && typeof SharedArrayBuffer === 'function'
    && self.crossOriginIsolated !== false;
}

/**
 * Dock one ligand into one receptor.
 * @param {object} opts  receptorPDBQT, ligandPDBQT, box, exhaustiveness, numModes,
 *                       seed, cpu, scoreOnly, onLog
 * @returns {Promise<{pdbqt: string, stdout: string, stderr: string, seconds: number}>}
 */
export function dock(opts) {
  const {
    receptorPDBQT, ligandPDBQT, box, exhaustiveness = 8, numModes = 9,
    seed = 42, cpu = Math.min(4, (navigator.hardwareConcurrency || 2)),
    scoreOnly = false, localOnly = false, onLog = () => {},
  } = opts;

  const params = {
    center_x: box.center_x, center_y: box.center_y, center_z: box.center_z,
    size_x: box.size_x, size_y: box.size_y, size_z: box.size_z,
    cpu, seed, exhaustiveness, num_modes: numModes, energy_range: 3,
  };
  if (scoreOnly) { params.score_only = true; delete params.exhaustiveness; }
  if (localOnly) { params.local_only = true; }

  return new Promise((resolve, reject) => {
    const started = performance.now();
    let stdout = '';
    let stderr = '';
    let fs = null;
    let settled = false;

    const fail = (e) => {
      if (settled) return;
      settled = true;
      reject(e instanceof Error ? e : new Error(String(e || 'The docking engine stopped unexpectedly')));
    };

    import('../engine/vina.1.0.5.js')
      .then((mod) => new mod.default({
        noInitialRun: true,
        locateFile: (p) => 'engine/' + p,
        preRun: [(self_) => {
          self_.FS.writeFile('/receptor.pdbqt', receptorPDBQT);
          self_.FS.writeFile('/ligand.pdbqt', ligandPDBQT);
          fs = self_;
        }],
        print: (t) => { stdout += t + '\n'; onLog(t); },
        printErr: (t) => { stderr += t + '\n'; },
        onExit: () => {
          if (settled) return;
          try {
            const out = scoreOnly ? '' : fs.FS.readFile('/ligand_out.pdbqt', { encoding: 'utf8' });
            settled = true;
            resolve({ pdbqt: out, stdout, stderr, seconds: (performance.now() - started) / 1000 });
          } catch (e) {
            fail(new Error('Docking finished but produced no poses. ' + (stderr.trim() || '')));
          }
        },
        onError: fail,
        catchError: fail,
      }))
      .then((m) => m.ready)
      .then((m) => {
        const args = [];
        for (const [k, v] of Object.entries(params)) {
          if (v === false) continue;
          args.push('--' + k);
          if (v !== true) args.push(String(v));
        }
        args.push('--receptor', '/receptor.pdbqt', '--ligand', '/ligand.pdbqt');
        if (!scoreOnly) args.push('--out', '/ligand_out.pdbqt');
        m.callMain(args);
      })
      .catch(fail);
  });
}

/** Pull the affinity table out of Vina's own output. */
export function parseScoreOnly(stdout) {
  const m = stdout.match(/Estimated Free Energy of Binding\s*:\s*(-?\d+\.\d+)/);
  return m ? parseFloat(m[1]) : null;
}
