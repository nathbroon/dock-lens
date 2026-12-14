# Dock Lens

Draw a molecule on your phone, give a PDB code, and dock — with no server doing
the work. The protein is fetched from RCSB and prepared automatically, the
ligand is built in 3D from the drawing, AutoDock Vina runs in the browser, and
the result comes back as a pose you can turn around in your hand next to the
co-crystallised ligand, with the key interactions drawn in.

Nothing but the structure download leaves the device.

## How it works

| Step | What happens | Who does it |
|---|---|---|
| Target | `files.rcsb.org` PDB fetched; waters and crystallisation additives dropped; ions and cofactors kept; the largest bound ligand defines the site and the box; the pocket neighbourhood is protonated at pH 7.4 with Gasteiger charges and written as a rigid PDBQT | `js/chem.js` + Open Babel (WASM) |

The receptor is prepared in fragments of about a dozen residues. Open Babel's
perception recurses once per atom and a whole protein overflows the WebAssembly
stack on iOS Safari, which allows far less of it than desktop Chrome. Cuts are
placed at the residues furthest from the site, so the chain termini Open Babel
caps and protonates sit away from the pocket; Vina ignores the charge column, so
nothing else is lost.
| Draw | Sketch or paste SMILES; protonated at pH 7.4; a 3D conformer generated with MMFF94; written as a flexible PDBQT | JSME + Open Babel (WASM) |
| Dock | AutoDock Vina 1.2.3 searches the box on the device's own cores | Vina compiled to WebAssembly |
| View | Pose over the crystal ligand, protein in several representations, contacts as dotted lines, best-match heavy-atom RMSD | 3Dmol.js |

### Redocking with the coordinates thrown away

The *Redock* button takes the co-crystallised ligand, resolves its chemistry
from the PDB chemical component definition (falling back to perceiving it from
the geometry), reduces it to SMILES and **discards every coordinate**. The
conformer is then built from scratch, exactly as a drawn structure would be, so
the crystal pose is never an input. The RMSD shown afterwards is therefore a
real pose-recovery number and a fair sanity check on the rest of the session —
sub-2 Å is the usual yardstick for a successful redock.

## Running it

Any static host works, with one requirement: the multi-threaded Vina build
needs `SharedArrayBuffer`, so the page must be cross-origin isolated.
`coi-serviceworker.js` installs a service worker that supplies the COOP/COEP
headers, which is what makes GitHub Pages viable. The first visit may reload
once while that worker takes over.

Locally:

```sh
python3 -m http.server 8000    # then open http://localhost:8000
```

## Validation

Redocking the native ligand (coordinates discarded, conformer rebuilt from the
graph), exhaustiveness 4 on two slow cores, bond orders perceived from geometry
rather than from the component definitions:

| Entry | Ligand | Score (kcal/mol) | RMSD | Time |
|---|---|---|---|---|
| 5X72 | P59, PDEδ | −11.0 | 0.48 Å | 15 s |
| 1UW6 | NEV, HIV-1 RT | −6.3 | 1.12 Å | 8 s |
| 1XDN | ATP | −9.7 | 1.74 Å | 74 s (exh. 8) |
| 1S63 | FII, zinc MMP | −8.9 | 5.6 Å | 28 s |
| 1IEP | STI, imatinib | — | — | still searching at 25 min |

1S63 is a fair failure: the ligand coordinates the catalytic zinc and Vina has
no term for metal coordination. 1IEP shows the practical ceiling — 37 heavy
atoms and eight rotatable bonds in a 12,000 Å³ box is more than a handheld
search wants to attempt.

## Limits worth keeping in mind

- Rigid receptor, flexible ligand. Induced fit is not modelled.
- Vina's empirical score ranks poses of one ligand far better than it ranks
  different chemotypes against each other.
- Protonation comes from Open Babel's pH model, not from inspecting the site;
  tautomers are not enumerated.
- Waters are removed by default, including any that bridge the ligand.
- The site is chosen by size and contact count. Check it before trusting the
  result; a warning appears when the chosen site barely touches the protein.
- RMSD is best-match by element rather than graph-symmetry-aware, so symmetric
  ligands can read slightly optimistic.

## Licensing

GPL-3.0-or-later. Open Babel ships inside this app and is GPL-2.0-or-later,
which makes the combined work copyleft; AutoDock Vina is Apache-2.0, compatible
with GPLv3 but not GPLv2, so v3 is the version that fits.

Bundled components, all unmodified:

- **AutoDock Vina 1.2.3** — Apache-2.0. WebAssembly build from
  [Webina](https://github.com/durrantlab/webina) (Jacob D. Durrant).
  Cite Eberhardt *et al.*, *J. Chem. Inf. Model.* 2021 and Trott & Olson,
  *J. Comput. Chem.* 2010.
- **Open Babel** — GPL-2.0-or-later. WASM build from Webina's PDBQTConvert.
- **JSME** — Peter Ertl and Bruno Bienfait.
- **3Dmol.js** — BSD-3-Clause.

© 2026 Nathan Brown, Croftware · nathan@croftware.com
