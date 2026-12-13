/* Dock Lens — 3D scene built on 3Dmol.js (BSD-3-Clause).
   Copyright (c) 2026 Nathan Brown, Croftware. */

export const INTERACTION_STYLE = {
  hbond:       { color: '0x38bdf8', label: 'H-bond' },
  ionic:       { color: '0xf472b6', label: 'Ionic' },
  hydrophobic: { color: '0x9ca3af', label: 'Hydrophobic' },
  pi:          { color: '0xfbbf24', label: 'π-stacking' },
  halogen:     { color: '0x34d399', label: 'Halogen bond' },
};

export class Scene {
  constructor(el) {
    this.viewer = $3Dmol.createViewer(el, { backgroundColor: '#0b1020', antialias: true });
    this.models = {};
    this.state = {
      receptor: 'cartoon',
      pocket: true,
      reference: true,
      interactions: true,
      hydrogens: false,
      spin: false,
    };
    this.pocketCentre = null;
  }

  clear() {
    this.viewer.removeAllModels();
    this.viewer.removeAllShapes();
    this.viewer.removeAllLabels();
    this.viewer.removeAllSurfaces();
    this.models = {};
  }

  setReceptor(pdbText) {
    this.models.receptor = this.viewer.addModel(pdbText, 'pdb');
  }

  setPose(pdbText) {
    if (this.models.pose) this.viewer.removeModel(this.models.pose);
    this.models.pose = this.viewer.addModel(pdbText, 'pdb');
  }

  setReference(pdbText) {
    if (this.models.reference) this.viewer.removeModel(this.models.reference);
    this.models.reference = pdbText ? this.viewer.addModel(pdbText, 'pdb') : null;
  }

  setInteractions(list) {
    this.interactions = list || [];
  }

  focus(centre) {
    this.pocketCentre = centre;
  }

  /** Rebuild every representation from the current state. */
  render() {
    const v = this.viewer;
    v.removeAllShapes();
    v.removeAllLabels();
    v.removeAllSurfaces();
    v.setStyle({}, {});

    const s = this.state;
    const hSel = s.hydrogens ? {} : { elem: 'H', invert: true };

    if (this.models.receptor) {
      const rm = { model: this.models.receptor.getID() };
      if (s.receptor === 'cartoon') {
        v.setStyle(rm, { cartoon: { colorscheme: 'chain', opacity: 0.95, thickness: 0.35 } });
      } else if (s.receptor === 'cartoon-surface') {
        v.setStyle(rm, { cartoon: { colorscheme: 'chain', opacity: 1 } });
        v.addSurface($3Dmol.SurfaceType.VDW, { opacity: 0.55, colorscheme: 'whiteCarbon' }, rm);
      } else if (s.receptor === 'surface') {
        v.addSurface($3Dmol.SurfaceType.MS, { opacity: 0.9, colorscheme: 'whiteCarbon' }, rm);
      } else if (s.receptor === 'sticks') {
        v.setStyle({ ...rm, ...hSel }, { stick: { radius: 0.12, colorscheme: 'grayCarbon' } });
      } else if (s.receptor === 'ribbon') {
        v.setStyle(rm, { cartoon: { style: 'trace', color: '#7dd3fc', thickness: 0.2 } });
      } // 'none' leaves the protein hidden

      // Pocket residues as thin sticks, whatever the main representation.
      if (s.pocket && this.pocketCentre) {
        const near = {
          ...rm,
          within: { distance: 5.0, sel: { model: this.models.pose ? this.models.pose.getID() : rm.model } },
        };
        const sel = this.models.pose
          ? { ...near, not: { elem: 'H' } }
          : { ...rm, byres: true, within: { distance: 5, sel: {} } };
        try {
          v.addStyle(sel, { stick: { radius: 0.14, colorscheme: 'cyanCarbon' } });
        } catch (e) { /* selection unsupported, skip quietly */ }
      }
    }

    if (this.models.reference && s.reference) {
      v.setStyle({ model: this.models.reference.getID(), ...hSel },
        { stick: { radius: 0.16, color: '#64748b', opacity: 0.9 } });
    }

    if (this.models.pose) {
      v.setStyle({ model: this.models.pose.getID(), ...hSel },
        { stick: { radius: 0.22, colorscheme: 'magentaCarbon' } });
    }

    if (s.interactions && this.interactions) {
      const seen = new Set();
      for (const it of this.interactions) {
        const st = INTERACTION_STYLE[it.type] || INTERACTION_STYLE.hydrophobic;
        this.viewer.addCylinder({
          start: { x: it.lig.x, y: it.lig.y, z: it.lig.z },
          end: { x: it.rec.x, y: it.rec.y, z: it.rec.z },
          radius: it.type === 'hydrophobic' ? 0.035 : 0.055,
          dashed: true,
          dashLength: 0.35,
          gapLength: 0.3,
          fromCap: 1, toCap: 1,
          color: st.color,
        });
        const key = it.rec.chain + it.rec.resSeq;
        if (!seen.has(key) && it.type !== 'hydrophobic') {
          seen.add(key);
          this.viewer.addLabel(`${it.rec.resName}${it.rec.resSeq}`, {
            position: { x: it.rec.x, y: it.rec.y, z: it.rec.z },
            backgroundColor: '#0b1020', backgroundOpacity: 0.65,
            fontColor: '#e2e8f0', fontSize: 11, borderThickness: 0,
            inFront: true,
          });
        }
      }
    }

    v.render();
  }

  zoomToPose() {
    if (this.models.pose) this.viewer.zoomTo({ model: this.models.pose.getID() });
    else this.viewer.zoomTo();
    this.viewer.zoom(0.85);
    this.viewer.render();
  }

  toggleSpin(on) {
    this.state.spin = on;
    this.viewer.spin(on ? 'y' : false);
  }

  resize() { this.viewer.resize(); this.viewer.render(); }
}
