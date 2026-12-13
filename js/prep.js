/* Dock Lens — structure preparation through Open Babel compiled to WebAssembly.
   Open Babel is GPL-2.0; the WASM build and the conversion approach come from
   Jacob Durrant's PDBQTConvert (part of the Webina project).
   Copyright (c) 2026 Nathan Brown, Croftware. */

let obPromise = null;
let obModule = null;
const obLog = [];

/** Whatever Open Babel complained about most recently. */
export const openBabelLog = () => obLog.slice(-8);

/**
 * Load the Open Babel WASM module once and reuse it.
 *
 * Its module object is "thenable" but never drops its own `then`, so handing it
 * to a promise sends the resolution machinery round in circles for ever. It is
 * kept in a module-level variable instead and returned inside a wrapper that no
 * promise will try to unwrap.
 * @returns {Promise<{OB: object}>}
 */
export function openBabel() {
  if (!obPromise) {
    obPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'engine/openbabel.js';
      s.onload = () => {
        try {
          // eslint-disable-next-line no-undef
          const m = OpenBabelModule({
            locateFile: (p) => 'engine/' + p,
            // Open Babel narrates every force-field step; keep it off the console.
            print: () => {},
            printErr: (t) => { if (/error|warning/i.test(t)) obLog.push(t); },
          });
          m.then((mod) => {
            if (obModule) return;      // `then` fires again on every later call
            obModule = mod || m;
            resolve({ OB: obModule });
          });
        } catch (e) { reject(e); }
      };
      s.onerror = () => reject(new Error('Could not load the Open Babel engine'));
      document.head.appendChild(s);
    });
  }
  return obPromise;
}

function withConversion(OB, fn) {
  const conv = new OB.ObConversionWrapper();
  try {
    return fn(conv);
  } finally {
    conv.delete();
  }
}

/** Basic properties of a molecule given as SMILES. */
export async function describeSmiles(smiles) {
  const { OB } = await openBabel();
  return withConversion(OB, (conv) => {
    conv.setInFormat('', 'smi');
    const mol = new OB.OBMol();
    try {
      conv.readString(mol, smiles);
      if (mol.NumAtoms() === 0) throw new Error('No atoms could be read from that structure');
      conv.setOutFormat('', 'can');
      const can = conv.writeString(mol, true);
      return { formula: mol.GetFormula(), mw: mol.GetMolWt(true), nAtoms: mol.NumAtoms(), smiles: can.trim() };
    } finally {
      mol.delete();
    }
  });
}

/**
 * Build a 3D, protonated, docking-ready ligand.
 * The input may be SMILES or a 2D/3D molfile; in both cases 3D coordinates are
 * generated from scratch with MMFF94, so nothing is carried over from the input.
 * @returns {{pdbqt: string, sdf: string, formula: string, mw: number, smiles: string}}
 */
export async function prepareLigand(input, format = 'smi') {
  const { OB } = await openBabel();
  return withConversion(OB, (conv) => {
    conv.setInFormat('', format);
    const mol = new OB.OBMol();
    try {
      conv.readString(mol, input);
      if (mol.NumAtoms() === 0) throw new Error('That structure could not be read');
      mol.StripSalts(4); // keep the largest fragment

      // Protonate for pH 7.4, then build a 3D conformer with MMFF94.
      mol.AddHydrogensWithParam(false, true, 7.4);
      const gen = new OB.OB3DGenWrapper();
      gen.generate3DStructure(mol, 'MMFF94');

      conv.setOutFormat('', 'can');
      const smiles = conv.writeString(mol, true).trim();
      conv.setOutFormat('', 'sdf');
      const sdf = conv.writeString(mol, false);
      conv.setOutFormat('', 'pdbqt');
      const pdbqt = conv.writeString(mol, false);
      if (!/^\s*(ATOM|HETATM)/m.test(pdbqt)) throw new Error('No docking-ready atoms were produced');
      return { pdbqt, sdf, formula: mol.GetFormula(), mw: mol.GetMolWt(true), smiles };
    } finally {
      mol.delete();
    }
  });
}

/**
 * Prepare a rigid receptor: hydrogens added at pH 7.4, Gasteiger charges,
 * no rotatable-bond branches (Vina's rigid receptor convention).
 */
export async function prepareReceptorPDBQT(pdbText) {
  const { OB } = await openBabel();
  return withConversion(OB, (conv) => {
    conv.setInFormat('', 'pdb');
    const mol = new OB.OBMol();
    try {
      conv.readString(mol, pdbText);
      if (mol.NumAtoms() === 0) throw new Error('The receptor could not be read');
      mol.AddHydrogensWithParam(false, true, 7.4);
      conv.addOption('r', OB.ObConversion_Option_type.OUTOPTIONS, ''); // rigid
      conv.setOutFormat('', 'pdbqt');
      const pdbqt = conv.writeString(mol, false);
      return { pdbqt, nAtoms: mol.NumAtoms() };
    } finally {
      mol.delete();
    }
  });
}

/**
 * Reduce a co-crystallised ligand to its chemistry alone.
 * Everything positional is discarded — only the molecular graph survives, as
 * SMILES — so a redock starts from the same blank slate as a drawn structure.
 */
export async function topologyOnlySmiles(molText, format = 'sdf') {
  const { OB } = await openBabel();
  return withConversion(OB, (conv) => {
    conv.setInFormat('', format);
    const mol = new OB.OBMol();
    try {
      conv.readString(mol, molText);
      if (mol.NumAtoms() === 0) throw new Error('The co-crystallised ligand could not be read');
      mol.StripSalts(4);
      mol.DeleteHydrogens();
      conv.setOutFormat('', 'can');
      const smiles = conv.writeString(mol, true).trim();
      if (!smiles) throw new Error('No SMILES could be derived from the co-crystallised ligand');
      return smiles;
    } finally {
      mol.delete();
    }
  });
}

/** Convert anything Open Babel can read into a PDB block for the viewer. */
export async function toPDB(text, format) {
  const { OB } = await openBabel();
  return withConversion(OB, (conv) => {
    conv.setInFormat('', format);
    const mol = new OB.OBMol();
    try {
      conv.readString(mol, text);
      conv.setOutFormat('', 'pdb');
      return conv.writeString(mol, false);
    } finally {
      mol.delete();
    }
  });
}
