// Réception des transferts entre magasins d'une même entreprise.
// Un envoi de BIBWA vers PLAZA crée chez PLAZA un « arrivage » à confirmer ; la confirmation ajoute le stock de PLAZA
// en une seule opération, une seule fois, et BIBWA voit que son envoi est reçu.
'use strict';
const crypto = require('node:crypto');
const cle = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const FICHE = ['cat', 'gamme', 'densite', 'long', 'larg', 'ep', 'seuil'];

module.exports = (base, Refus) => {
  const { q, ecrireDoc } = base;
  base.db.exec(`CREATE TABLE IF NOT EXISTS liens (source TEXT NOT NULL REFERENCES entreprises(id) ON DELETE CASCADE, transfert TEXT NOT NULL,
    dest TEXT NOT NULL REFERENCES entreprises(id) ON DELETE CASCADE, PRIMARY KEY (source, transfert))`);
  const doc = (ent, coll, id) => { const r = q('SELECT data, supprime, seq FROM documents WHERE entreprise=? AND coll=? AND id=?').get(ent, coll, id); return r && { d: JSON.parse(r.data), supprime: !!r.supprime, seq: r.seq }; };
  const magasin = ent => q('SELECT id, nom, groupe FROM entreprises WHERE id=?').get(ent);
  // Seulement les magasins qui portent le même nom d'entreprise : jamais ceux d'un autre client
  function freres(ent){ const e = magasin(ent), g = cle(e.groupe); return g ? q('SELECT id, nom, groupe FROM entreprises WHERE id<>?').all(ent).filter(x => cle(x.groupe) === g) : []; }
  function destinataire(ent, nom){ const l = freres(ent).filter(x => cle(x.nom) === cle(nom)); return l.length === 1 ? l[0] : null; }
  const lignesDe = t => (Array.isArray(t.lignes) ? t.lignes : []).filter(l => l && Number(l.qte) > 0);
  const pieces = l => l.reduce((s, x) => s + Number(x.qte), 0);
  const actif = t => t && !t.supprime && t.d.statut !== 'annulé';
  const memes = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  function noterSource(source, tid, reception, reveils){
    const t = doc(source, 'transferts', tid);
    if(t && !t.supprime && !memes(t.d.reception, reception)){ ecrireDoc(source, 'transferts', tid, { reception }); reveils.add(source); }
  }

  // Appelé après chaque transfert reçu d'un appareil (dans la même opération)
  function suivre(ent, tid, reveils){
    const t = doc(ent, 'transferts', tid); if(!t) return;
    if(t.d.sens === 'reception') return t.d.arrivage ? suivreReception(ent, tid, t, reveils) : undefined;
    if(t.d.sens !== 'envoi') return;
    const lien = q('SELECT dest FROM liens WHERE source=? AND transfert=?').get(ent, tid);
    if(!lien && !t.d.confirmer) return;   // anciens transferts, enregistrés avant cette fonction : on n'y touche pas
    const aid = ent + '_' + tid;
    let a = lien && doc(lien.dest, 'arrivages', aid), dest = lien && magasin(lien.dest);
    if(!(a && a.d.statut === 'confirmé')){
      const voulu = actif(t) && lignesDe(t.d).length ? destinataire(ent, t.d.magasin) : null;
      if(a && a.d.statut === 'attente' && (!voulu || voulu.id !== lien.dest)){ ecrireDoc(lien.dest, 'arrivages', aid, { statut: 'annulé', supprime: true }); reveils.add(lien.dest); a = null; }
      dest = voulu;
      if(voulu){
        const conf = doc(ent, 'config', 'magasin');
        const contenu = { source: ent, transfert: tid, de: magasin(ent).nom, date: t.d.date, note: String(t.d.note || ''), num: `TRS-${new Date(t.d.date).getFullYear()}-${String(t.d.num ?? '?').padStart(4, '0')}`,
          lignes: lignesDe(t.d).map(l => { const p = l.pid && doc(ent, 'produits', String(l.pid)), fiche = {}; if(p) FICHE.forEach(k => { if(p.d[k] !== undefined) fiche[k] = p.d[k]; });
            return { nom: String(l.nom ?? ''), qte: Number(l.qte), fiche: { cat: l.cat || 'Autre', ...fiche }, prix: p ? Number(p.d.prix) || 0 : 0 }; }), devise: conf && conf.d.devise === 'FC' ? 'FC' : '$' };
        const avant = a && a.d.statut === 'attente' ? Object.fromEntries(Object.keys(contenu).map(k => [k, a.d[k]])) : null;
        if(!memes(avant, contenu)){ ecrireDoc(voulu.id, 'arrivages', aid, { ...contenu, statut: 'attente' }); reveils.add(voulu.id); }
        q('INSERT INTO liens VALUES (?,?,?) ON CONFLICT (source, transfert) DO UPDATE SET dest=excluded.dest').run(ent, tid, voulu.id);
        a = doc(voulu.id, 'arrivages', aid);
      }
    }
    // Toujours recalculé : un appareil en retard ne peut pas remettre un ancien état
    noterSource(ent, tid, !dest || !a ? null : a.d.statut === 'confirmé' ? a.d.resultat : { magasin: dest.nom, statut: 'attente' }, reveils);
  }
  // Le magasin qui a reçu corrige ou annule sa réception
  function suivreReception(ent, tid, t, reveils){
    const aid = String(t.d.arrivage), a = doc(ent, 'arrivages', aid); if(!a || a.d.statut !== 'confirmé' || a.d.recu !== tid) return;
    if(actif(t)){
      const resultat = { ...a.d.resultat, pieces: pieces(lignesDe(t.d)) };
      if(!memes(resultat, a.d.resultat)){ ecrireDoc(ent, 'arrivages', aid, { resultat, supprime: true }); noterSource(a.d.source, a.d.transfert, resultat, reveils); }
      return;
    }
    const encore = actif(doc(a.d.source, 'transferts', a.d.transfert));
    ecrireDoc(ent, 'arrivages', aid, { statut: encore ? 'attente' : 'annulé', recu: null, resultat: null, supprime: !encore });
    noterSource(a.d.source, a.d.transfert, encore ? { magasin: magasin(ent).nom, statut: 'attente' } : null, reveils);
  }

  function confirmer(ent, corps){
    return base.transaction(() => {
      const reveils = new Set([ent]), aid = String(corps.id || ''), a = doc(ent, 'arrivages', aid);
      if(!a) throw new Refus(404, 'Transfert introuvable', 'inconnu');
      if(a.d.statut === 'confirmé') throw new Refus(409, 'Ce transfert est déjà confirmé', 'deja');
      if(a.d.statut !== 'attente') throw new Refus(409, 'Ce transfert a été annulé par ' + a.d.de, 'deja');
      if(a.seq !== corps.version) throw new Refus(409, a.d.de + ' vient de modifier ce transfert : vérifiez-le à nouveau', 'change');
      const date = new Date().toISOString(), moi = magasin(ent).nom, resultat = { magasin: moi, statut: 'confirmée', date, envoyees: pieces(a.d.lignes), pieces: pieces(a.d.lignes) };
      let recu = null;
      if(!corps.sansStock){
        const choix = corps.lignes;
        if(!Array.isArray(choix) || choix.length !== a.d.lignes.length) throw new Refus(400, 'Lignes incomplètes');
        const conf = doc(ent, 'config', 'magasin'), c = conf ? conf.d : {}, lignes = [], ecarts = [];
        choix.forEach((x, i) => {
          const l = a.d.lignes[i], qte = x && x.qte;
          if(!Number.isInteger(qte) || qte < 0 || qte > 1e6) throw new Refus(400, 'Quantité invalide : ' + l.nom);
          if(qte !== l.qte) ecarts.push(`${l.nom} : ${qte} reçu(s) sur ${l.qte}`);
          if(!qte) return;
          let pid = String(x.pid || ''), p;
          if(x.nouveau){
            pid = 'p' + crypto.randomBytes(8).toString('hex');
            const fiche = { ...l.fiche, nom: l.nom, prix: a.d.devise === (c.devise === 'FC' ? 'FC' : '$') ? l.prix : 0, stock: 0 };
            ecrireDoc(ent, 'produits', pid, fiche); p = { d: fiche };
          } else { p = doc(ent, 'produits', pid); if(!p || p.supprime) throw new Refus(400, 'Article introuvable dans votre stock : ' + l.nom); }
          ecrireDoc(ent, 'produits', pid, { stock: { $plus: qte } });
          lignes.push({ pid, nom: p.d.nom, cat: p.d.cat, qte });
        });
        if(!lignes.length) throw new Refus(400, 'Indiquez au moins une pièce reçue');
        const num = (Number(c.numTransfert) || 0) + 1; recu = 'r' + crypto.randomBytes(8).toString('hex');
        ecrireDoc(ent, 'config', 'magasin', { numTransfert: num });
        ecrireDoc(ent, 'transferts', recu, { num, date, sens: 'reception', magasin: a.d.de, lignes, statut: 'fait', arrivage: aid, note: [a.d.num, a.d.note, ecarts.length && 'Écart : ' + ecarts.join(', ')].filter(Boolean).join(' · ') });
        resultat.pieces = pieces(lignes);
      }
      ecrireDoc(ent, 'arrivages', aid, { statut: 'confirmé', recu, resultat, supprime: true });
      noterSource(a.d.source, a.d.transfert, resultat, reveils);
      return reveils;
    });
  }
  return { suivre, confirmer, freres };
};
