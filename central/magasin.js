// Stock réel, mouvements et ventes d'un magasin, calculés comme dans Kevmag (même numérotation, mêmes règles).
'use strict';
const an = d => new Date(d).getFullYear(), n4 = n => String(n ?? '?').padStart(4, '0');
const NUM = {
  vente: v => v.num ? String(v.num).padStart(5, '0') : String(v.id).slice(-6).toUpperCase(),
  acompte: a => `ACP-${an(a.date)}-${n4(a.num)}`, echange: e => `ECH-${an(e.date)}-${n4(e.num)}`,
  transfert: t => `${t.sens === 'envoi' ? 'TRS' : 'TRR'}-${an(t.date)}-${n4(t.num)}`, usine: e => e.num ? `BRU-${an(e.date)}-${n4(e.num)}` : 'Entrée',
};
const nbr = v => Number(v) || 0, liste = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];

// lire(collection) renvoie les documents non supprimés du magasin
function stock(lire){
  const produits = lire('produits').map(p => { const s = nbr(p.stock); return { id: p.id, nom: String(p.nom ?? ''), cat: String(p.cat || 'Autre'), gamme: String(p.gamme || ''), prix: nbr(p.prix), stock: s, etat: s < 0 ? 'à livrer' : s === 0 ? 'épuisé' : s <= nbr(p.seuil) ? 'bas' : '' }; });
  return produits.sort((a, b) => a.cat.localeCompare(b.cat, 'fr') || a.nom.localeCompare(b.nom, 'fr', { numeric: true }));
}
function mouvements(lire){
  const ev = [], add = (date, l, sens, type, ref, detail) => { const q = sens * nbr(l.qte); if(date && q && l.pid) ev.push({ date: String(date), pid: l.pid, nom: String(l.nom ?? '') + (l.desc ? ` (${l.desc})` : ''), qte: q, type, ref, detail: detail || '' }); };
  lire('ventes').forEach(v => { if(!v.acompte) liste(v.lignes).forEach(l => add(v.date, l, -1, 'vente', 'Reçu ' + NUM.vente(v), [v.client, v.paiement].filter(Boolean).join(' · '))); });   // acompte livré : déjà sorti à la réservation
  lire('acomptes').forEach(a => liste(a.lignes).forEach(l => { add(a.date, l, -1, 'acompte', NUM.acompte(a), a.client); if(a.statut === 'annulé') add(a.dateAnnul || a.date, l, 1, 'acompte', NUM.acompte(a), 'Acompte annulé (retour)'); }));
  lire('echanges').forEach(e => { liste(e.rendus).forEach(l => add(e.date, l, 1, 'échange', NUM.echange(e), ['Article rapporté', e.client].filter(Boolean).join(' · '))); liste(e.nouveaux).forEach(l => add(e.date, l, -1, 'échange', NUM.echange(e), ['Article donné', e.client].filter(Boolean).join(' · '))); });
  lire('transferts').forEach(t => liste(t.lignes).forEach(l => { const s = t.sens === 'envoi' ? -1 : 1, type = s < 0 ? 'transfert envoyé' : 'transfert reçu';
    add(t.date, l, s, type, NUM.transfert(t), (s < 0 ? 'vers ' : 'de ') + (t.magasin || '?') + (t.note ? ' · ' + t.note : '') + (t.reception && t.statut !== 'annulé' ? t.reception.statut === 'confirmée' ? ` · ✅ reçu (${t.reception.pieces} sur ${t.reception.envoyees})` : ' · ⏳ à confirmer' : '')); if(t.statut === 'annulé') add(t.dateAnnul || t.date, l, -s, type, NUM.transfert(t), 'Transfert annulé · ' + (t.magasin || '')); }));
  lire('entrees').forEach(e => add(e.date, e, 1, 'usine', NUM.usine(e), e.note));
  return ev.sort((a, b) => b.date.localeCompare(a.date));
}
const paye = (v, devise) => { const p = v.paye || { dev: v.devise || devise, montant: v.total }; return p.dev === 'MIX' ? { '$': nbr(p.mix && p.mix.$), FC: nbr(p.mix && p.mix.FC) } : { '$': 0, FC: 0, [p.dev === 'FC' ? 'FC' : '$']: nbr(p.montant) }; };
function ventes(lire, devise){
  return lire('ventes').map(v => ({ id: v.id, date: String(v.date || ''), num: NUM.vente(v), client: String(v.client || ''), paiement: v.acompte ? 'Acompte livré (déjà payé)' : String(v.paiement || ''), total: nbr(v.total), devise: v.devise || devise, taux: nbr(v.paye && v.paye.taux),
    paye: v.acompte ? { '$': 0, FC: 0 } : paye(v, devise), lignes: liste(v.lignes).map(l => ({ pid: l.pid, nom: String(l.nom ?? '') + (l.desc ? ` (${l.desc})` : ''), qte: nbr(l.qte), prix: nbr(l.prix) })) })).sort((a, b) => b.date.localeCompare(a.date));
}
module.exports = { stock, mouvements, ventes };
