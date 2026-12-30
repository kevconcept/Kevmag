'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { creerServeur } = require('../serveur.js');
let s, url, dossier, cookie = '';
before(async () => {
  dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'central-'));
  s = await creerServeur({ dossier, adminMdp: 'motdepasse-admin', attente: 400 });
  await new Promise(ok => s.serveur.listen(0, '127.0.0.1', ok)); url = 'http://127.0.0.1:' + s.serveur.address().port;
});
after(async () => { await s.fermer(); fs.rmSync(dossier, { recursive: true }); });
async function j(chemin, { m = 'GET', corps, jeton, h = {} } = {}){
  const r = await fetch(url + chemin, { method: m, headers: { ...(corps ? { 'Content-Type': 'application/json' } : {}), ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}), ...(chemin.startsWith('/admin') ? { cookie } : {}), ...h }, body: corps && JSON.stringify(corps) });
  if(r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return { s: r.status, o: await r.json() };
}
const adm = (c, m, corps) => j('/admin/api/' + c, { m, corps: corps || (m && m !== 'GET' ? {} : undefined) });
const creer = async (nom, plus) => { const r = await adm('entreprises', 'POST', { nom, email: nom + '@test.cd', ...plus }); assert.equal(r.s, 200, r.o.erreur); return { id: r.o.entreprise.id, mdp: r.o.motDePasse, email: nom + '@test.cd' }; };
const connecter = (e, appareil = 'a1') => j('/api/connexion', { m: 'POST', corps: { email: e.email, motDePasse: e.mdp, appareil } });
let n = 0; const pousser = (jeton, ops, lot = 'lot' + n++) => j('/api/pousser', { m: 'POST', jeton, corps: { lot, ops } });
const tirer = (jeton, depuis, attendre) => j('/api/changements', { m: 'POST', jeton, corps: { depuis, attendre } });

test('administration fermée sans mot de passe', async () => {
  assert.equal((await adm('entreprises')).s, 401);
  assert.equal((await adm('connexion', 'POST', { motDePasse: 'faux' })).s, 401);
  assert.equal((await adm('connexion', 'POST', { motDePasse: 'motdepasse-admin' })).s, 200);
  assert.equal((await adm('entreprises')).s, 200);
  assert.equal((await j('/admin/api/entreprises', { m: 'POST', h: { 'Content-Type': 'text/plain' } })).s, 415);
});
test('chaque entreprise ne voit que ses données', async () => {
  const a = await creer('alpha'), b = await creer('beta'), ja = (await connecter(a)).o.jeton, jb = (await connecter(b)).o.jeton;
  await pousser(ja, [{ c: 'produits', id: 'p1', d: { nom: 'Lit', stock: 5 } }]);
  assert.equal((await tirer(ja, { produits: 0 })).o.colls.produits[0].d.nom, 'Lit');
  assert.deepEqual((await tirer(jb, { produits: 0 })).o.colls, {});
  await pousser(jb, [{ c: 'produits', id: 'p1', d: { nom: 'Autre', stock: 1 } }]);
  assert.equal((await tirer(ja, { produits: 0 })).o.colls.produits[0].d.nom, 'Lit');
  assert.equal((await tirer('faux', { produits: 0 })).s, 401);
  assert.equal((await adm('entreprises', 'POST', { nom: 'x', email: 'ALPHA@test.cd' })).s, 409);
});
test('stock en différence ; un lot renvoyé ne compte qu’une fois ; un lot invalide n’est pas appliqué', async () => {
  const e = await creer('stock'), t = (await connecter(e)).o.jeton, t2 = (await connecter(e, 'a2')).o.jeton;
  await pousser(t, [{ c: 'produits', id: 'p', d: { stock: 10 } }]);
  for(let i = 0; i < 3; i++) await pousser(t, [{ c: 'produits', id: 'p', d: { stock: { $plus: -2 } } }], 'meme');
  await pousser(t2, [{ c: 'produits', id: 'p', d: { stock: { $plus: -3 } } }]);
  assert.equal((await pousser(t, [{ c: 'produits', id: 'p', d: { stock: 0 } }, { c: '../x', id: 'p', d: {} }])).s, 400);
  assert.equal((await tirer(t, { produits: 0 })).o.colls.produits[0].d.stock, 5);
});
test('suppression douce, ordre croissant et pagination', async () => {
  const e = await creer('ordre'), t = (await connecter(e)).o.jeton;
  for(let k = 0; k < 3; k++) await pousser(t, Array.from({ length: 400 }, (_, i) => ({ c: 'ventes', id: `v${k}-${i}`, d: { total: 1 } })));
  const r1 = (await tirer(t, { ventes: 0 })).o; assert.equal(r1.colls.ventes.length, 1000); assert.equal(r1.reste, true);
  const r2 = (await tirer(t, { ventes: r1.colls.ventes.at(-1).seq })).o; assert.equal(r2.colls.ventes.length, 200);
  await pousser(t, [{ c: 'ventes', id: 'v0-0', d: { supprime: true } }]);
  const r3 = (await tirer(t, { ventes: r2.colls.ventes.at(-1).seq })).o; assert.deepEqual([r3.colls.ventes[0].id, r3.colls.ventes[0].supprime], ['v0-0', true]);
  assert.equal((await adm(`entreprises/${e.id}/donnees/ventes`)).o.total, 1200);   // toujours conservée côté serveur
});
test('réception en direct', async () => {
  const e = await creer('direct'), t = (await connecter(e)).o.jeton;
  const p = tirer(t, { ventes: 0 }, true); await new Promise(ok => setTimeout(ok, 80));
  await pousser(t, [{ c: 'ventes', id: 'v', d: { total: 3 } }]);
  assert.equal((await p).o.colls.ventes[0].d.total, 3);
});
test('suspension, expiration, limite d’appareils, nouveau mot de passe', async () => {
  const e = await creer('licence', { max_appareils: 1 }), t = (await connecter(e)).o.jeton;
  assert.equal((await connecter(e, 'a2')).s, 403); assert.equal((await connecter(e)).s, 200);
  assert.equal((await tirer(t, {})).s, 401);   // l'ancien jeton du même appareil est remplacé
  const t2 = (await connecter(e)).o.jeton;
  await adm(`entreprises/${e.id}/etat`, 'POST', { actif: false }); assert.equal((await pousser(t2, [])).s, 403);
  await adm(`entreprises/${e.id}/etat`, 'POST', { actif: true }); assert.equal((await pousser(t2, [])).s, 200);
  await adm('entreprises/' + e.id, 'PUT', { nom: 'licence', email: e.email, expire: '2020-01-01' }); assert.equal((await pousser(t2, [])).s, 403);
  await adm('entreprises/' + e.id, 'PUT', { nom: 'licence', email: e.email });
  const m = (await adm(`entreprises/${e.id}/mot-de-passe`, 'POST')).o.motDePasse;
  assert.equal((await pousser(t2, [])).s, 401); assert.equal((await connecter(e)).s, 401); assert.equal((await connecter({ ...e, mdp: m })).s, 200);
});
test('code d’installation utilisable une seule fois', async () => {
  const e = await creer('codes'), t = (await connecter(e)).o.jeton, c = `/api/invitation/${e.id}/ABCD-2345`;
  await pousser(t, [{ c: 'invitations', id: 'ABCD-2345', d: { utilise: false, catalogue: [{ nom: 'Lit' }] } }]);
  assert.equal((await j(c)).o.catalogue.length, 1); assert.equal((await j(c, { m: 'POST', corps: {} })).s, 200);
  assert.equal((await j(c, { m: 'POST', corps: {} })).s, 409); assert.deepEqual((await j(c)).o, { utilise: true });
  assert.equal((await j(`/api/invitation/${e.id}/ZZZZ-2345`)).s, 404);
});
test('chiffres, export, suppression avec sauvegarde', async () => {
  const e = await creer('chiffres'), t = (await connecter(e)).o.jeton, date = new Date().toISOString();
  await pousser(t, [{ c: 'config', id: 'magasin', d: { taux: 2500, devise: '$' } }, { c: 'ventes', id: '1', d: { date, total: 10, devise: '$' } }, { c: 'ventes', id: '2', d: { date, total: 5000, devise: 'FC', paye: { taux: 2000 } } }, { c: 'ventes', id: '3', d: { date, total: 2500, devise: 'FC' } }, { c: 'ventes', id: '4', d: { date: '2020-01-01T10:00:00Z', total: 99, devise: '$' } }]);
  const v = (await adm('entreprises/' + e.id)).o.entreprise; assert.deepEqual(v.jour, { usd: 13.5, n: 3, sansTaux: 0 }); assert.equal(v.mdp, undefined);
  const x = (await adm(`entreprises/${e.id}/export`)).o; assert.equal(x.ventes.length, 4); assert.equal(x.ventes[0].id, '4'); assert.equal(x.boutique.nom, 'chiffres'); assert.ok(Array.isArray(x.produits));
  const av = (await adm('sauvegardes')).o.sauvegardes.length;
  assert.equal((await adm('entreprises/' + e.id, 'DELETE', { confirmer: 'non' })).s, 400); assert.equal((await adm('entreprises/' + e.id, 'DELETE', { confirmer: 'chiffres' })).s, 200);
  const sv = (await adm('sauvegardes')).o.sauvegardes; assert.equal(sv.length, av + 1); assert.equal((await pousser(t, [])).s, 401);
  const { DatabaseSync } = require('node:sqlite'), copie = new DatabaseSync(path.join(dossier, 'sauvegardes', sv[0].nom));
  assert.equal(copie.prepare('SELECT COUNT(*) AS n FROM documents WHERE entreprise=? AND coll=?').get(e.id, 'ventes').n, 4); copie.close();
});
test('trop d’essais bloqués', async () => {
  let r; for(let i = 0; i < 9; i++) r = await j('/api/connexion', { m: 'POST', corps: { email: 'inconnu@test.cd', motDePasse: 'x', appareil: 'z' } });
  assert.equal(r.s, 429);
});

test('stock réel, mouvements et ventes d’un magasin', async () => {
  const e = await creer('BIBWA', { groupe: 'Complast' }), t = (await connecter(e)).o.jeton, date = new Date().toISOString(), lignes = q => [{ pid: 'p', nom: 'Lit', qte: q, prix: 100 }];
  const v = (x, plus) => adm(`entreprises/${e.id}/magasin/${x}` + (plus || ''));
  await pousser(t, [{ c: 'produits', id: 'p', d: { nom: 'Lit', cat: 'Lit', stock: 14, seuil: 2, prix: 100 } }, { c: 'produits', id: 'z', d: { nom: 'Table', cat: 'Table', stock: 0 } },
    { c: 'entrees', id: 'e', d: { date, pid: 'p', nom: 'Lit', qte: 20, num: 1 } }, { c: 'ventes', id: 'v', d: { date, num: 7, lignes: lignes(2), total: 200, devise: '$', paye: { dev: 'MIX', taux: 2000, mix: { '$': 100, FC: 200000 } } } },
    { c: 'ventes', id: 'va', d: { date, num: 8, acompte: 'a', lignes: lignes(1), total: 100, devise: '$', paye: { dev: '$', montant: 100 } } }, { c: 'acomptes', id: 'a', d: { date, num: 1, statut: 'soldé', lignes: lignes(1) } },
    { c: 'transferts', id: 't1', d: { date, num: 1, sens: 'envoi', magasin: 'PLAZA', statut: 'fait', lignes: lignes(3) } }, { c: 'transferts', id: 't2', d: { date, num: 2, sens: 'envoi', magasin: 'CCT', statut: 'annulé', dateAnnul: date, lignes: lignes(5) } }, { c: 'ventes', id: 'vieille', d: { date: '2020-01-01T10:00:00Z', lignes: [], total: 9 } }]);
  assert.deepEqual((await v('stock')).o.produits.map(p => [p.nom, p.stock, p.etat]), [['Lit', 14, ''], ['Table', 0, 'épuisé']]);
  const m = (await v('mouvements')).o; assert.equal(m.lignes.reduce((s, x) => s + x.qte, 0), 14);   // la somme des mouvements retombe sur le stock réel
  assert.deepEqual((await v('mouvements', '?type=vente')).o.lignes.map(x => [x.qte, x.ref]), [[-2, 'Reçu 00007']]); assert.equal((await v('mouvements', '?q=plaza')).o.total, 1);
  const d = new Date(), j0 = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const r = (await v('ventes', `?du=${j0}&au=${j0}`)).o; assert.equal(r.total, 2); assert.deepEqual(r.somme, { usd: 300, sansTaux: 0, recu: { $: 100, FC: 200000 }, pieces: 3 }); assert.equal((await v('ventes')).o.total, 3);
  const l = (await adm('entreprises')).o.entreprises.find(x => x.id === e.id); assert.deepEqual([l.nom, l.groupe, l.stock], ['BIBWA', 'Complast', { pieces: 14, epuises: 1 }]);
});

test('transfert entre magasins : à confirmer, une seule fois, jamais chez un autre client', async () => {
  const mag = async (nom, groupe, email) => { const r = (await adm('entreprises', 'POST', { nom, groupe, email })).o; const e = { id: r.entreprise.id, email, mdp: r.motDePasse }; return { ...e, t: (await connecter(e)).o.jeton }; };
  const A = await mag('Bibwa A', 'Groupe X', 'xa@test.cd'), B = await mag('PLAZA', 'groupe x', 'xb@test.cd'), C = await mag('CCT', 'Groupe X', 'xc@test.cd'), Z = await mag('Plaza', 'Autre client', 'xz@test.cd'), S = await mag('PLAZA', '', 'xs@test.cd');
  const arr = async m => ((await tirer(m.t, { arrivages: 0 })).o.colls.arrivages || []).filter(x => !x.supprime), lire = async (m, c, id) => (await tirer(m.t, { [c]: 0 })).o.colls[c].find(x => x.id === id)?.d;
  const env = (id, plus) => pousser(A.t, [{ c: 'transferts', id, d: { num: 4, date: new Date().toISOString(), sens: 'envoi', magasin: ' plaza ', statut: 'fait', confirmer: true, lignes: [{ pid: 'a1', nom: 'Lit', qte: 5 }, { pid: 'a2', nom: 'Table', qte: 2 }], ...plus } }]);
  const conf = (m, a, lignes, plus) => j('/api/arrivages/confirmer', { m: 'POST', jeton: m.t, corps: { id: a.id, version: a.seq, lignes, ...plus } });
  await pousser(A.t, [{ c: 'produits', id: 'a2', d: { nom: 'Table', cat: 'Table', prix: 60, stock: 9 } }]); await pousser(B.t, [{ c: 'produits', id: 'b1', d: { nom: 'LIT', stock: 1 } }]);
  assert.deepEqual((await j('/api/magasins', { jeton: A.t })).o.magasins.sort(), ['CCT', 'PLAZA']);
  await env('vieux', { confirmer: undefined }); assert.equal((await arr(B)).length, 0);
  const attente = tirer(B.t, { arrivages: 0 }, true); await env('t1'); assert.equal((await attente).o.colls.arrivages.length, 1);
  assert.deepEqual([(await arr(C)).length, (await arr(Z)).length, (await arr(S)).length], [0, 0, 0]); assert.equal((await lire(A, 'transferts', 't1')).reception.statut, 'attente');
  assert.equal((await pousser(B.t, [{ c: 'arrivages', id: 'x', d: {} }])).s, 400);
  const v1 = (await arr(B))[0]; await env('t1', { lignes: [{ pid: 'a1', nom: 'Lit', qte: 6 }, { pid: 'a2', nom: 'Table', qte: 2 }] });
  const L = [{ qte: 5, pid: 'b1' }, { qte: 2, nouveau: true }]; assert.equal((await conf(B, v1, L)).o.code, 'change');
  const v2 = (await arr(B))[0]; assert.equal((await conf(C, v2, L)).s, 404); assert.equal((await conf(B, v2, [{ qte: 5, pid: 'b1' }, { qte: 2, pid: 'absent' }])).s, 400); assert.equal((await lire(B, 'produits', 'b1')).stock, 1);
  const r = await Promise.all([conf(B, v2, L), conf(B, v2, L)]); assert.deepEqual(r.map(x => x.s).sort(), [200, 409]);
  assert.equal((await lire(B, 'produits', 'b1')).stock, 6); const prods = (await tirer(B.t, { produits: 0 })).o.colls.produits; assert.deepEqual(prods.filter(x => x.id !== 'b1').map(x => [x.d.nom, x.d.stock, x.d.prix]), [['Table', 2, 60]]);
  const re = (await lire(A, 'transferts', 't1')).reception; assert.deepEqual([re.statut, re.pieces, re.envoyees, re.magasin], ['confirmée', 7, 8, 'PLAZA']);
  await env('t1', { statut: 'annulé', reception: { statut: 'attente' } }); assert.equal((await lire(A, 'transferts', 't1')).reception.statut, 'confirmée'); await env('t1');
  const rec = (await tirer(B.t, { transferts: 0 })).o.colls.transferts[0]; assert.match(rec.d.note, /5 reçu\(s\) sur 6/);
  await pousser(B.t, [{ c: 'transferts', id: rec.id, d: { statut: 'annulé' } }]); assert.equal((await arr(B)).length, 1); assert.equal((await lire(A, 'transferts', 't1')).reception.statut, 'attente');
  assert.equal((await conf(B, (await arr(B))[0], [], { sansStock: true })).s, 200); assert.equal((await lire(B, 'produits', 'b1')).stock, 6);
  await env('t2'); await env('t2', { magasin: 'CCT' }); assert.deepEqual([(await arr(B)).length, (await arr(C)).length], [0, 1]);
  await env('t2', { magasin: 'CCT', statut: 'annulé' }); assert.equal((await arr(C)).length, 0); assert.equal((await lire(A, 'transferts', 't2')).reception, null);
});

test('nombre d’appareils invalide : refusé, la limite n’est pas levée', async () => {
  for(const max_appareils of ['abc', -1, 1.5]) assert.equal((await adm('entreprises', 'POST', { nom: 'Limite', email: 'limite@test.cd', max_appareils })).s, 400);
  assert.equal((await adm('entreprises', 'POST', { nom: 'Limite', email: 'limite@test.cd', max_appareils: '3' })).o.entreprise.max_appareils, 3);
});

test('application : se déconnecter sans réseau garde les envois, qui partent à la reconnexion', async () => {
  const m = new Map(), recus = []; let reseau = true;
  const localStorage = { get length(){ return m.size; }, key: i => [...m.keys()][i], getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  const fetch = async (u, o) => { if(!reseau) throw new Error('coupure'); const c = JSON.parse(o.body); if(u.endsWith('/api/pousser')) recus.push(c.ops);
    return { ok: true, status: 200, json: async () => u.endsWith('/api/connexion') ? { jeton: 'j', entreprise: 'e1', nom: 'X' } : { ok: true } }; };
  const Central = require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../central.js'), 'utf8') + ';Central', { localStorage, fetch, crypto: globalThis.crypto, navigator: { userAgent: '', onLine: true }, URL, AbortController, setTimeout, clearTimeout, console });
  const app = () => Central.firebase.initializeApp({ apiKey: Central.cle('https://x.test'), projectId: '' });
  let a = app(); await a.auth().signInWithEmailAndPassword('a@b.cd', 'x'); reseau = false;
  const lot = a.firestore().batch(); lot.set(a.firestore().collection('ventes').doc('v1'), { total: 5 }); await lot.commit();
  await a.auth().signOut(); assert.equal(recus.length, 0); assert.equal(localStorage.getItem('kevmag-central'), null);
  reseau = true; a = app(); await a.auth().signInWithEmailAndPassword('a@b.cd', 'x'); await a.firestore().batch().commit();
  assert.deepEqual(recus[0].map(o => o.id), ['v1']); assert.equal(a.firestore().etatEnvoi(), null);
});
