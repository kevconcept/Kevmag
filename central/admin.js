'use strict';
// Les données viennent des magasins : elles sont toujours posées comme du texte (jamais comme du HTML).
const $ = s => document.querySelector(s);
const page = $('#page'), fenetre = $('#fenetre');
function el(nom, props = {}, ...enfants){
  const e = document.createElement(nom);
  for(const [k, v] of Object.entries(props)){ if(v == null || v === false) continue; if(k.startsWith('on')) e.addEventListener(k.slice(2), v); else if(k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...enfants.flat().filter(x => x != null && x !== false)); return e;
}
const nb = n => (Number(n) || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const usd = n => nb(n) + ' $';
const date = d => d && !isNaN(new Date(d)) ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const jour = d => d ? d.split('-').reverse().join('/') : 'Sans limite';
const taille = o => o > 1e6 ? nb(o / 1e6) + ' Mo' : nb(Math.ceil(o / 1e3)) + ' Ko';
let minuterie; function avis(t){ const a = $('#avis'); a.textContent = t; a.hidden = false; clearTimeout(minuterie); minuterie = setTimeout(() => a.hidden = true, 3500); }

async function api(chemin, methode = 'GET', corps){
  let r; try{ r = await fetch('/admin/api/' + chemin, { method: methode, headers: methode === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: methode === 'GET' ? undefined : JSON.stringify(corps || {}) }); }
  catch(e){ throw new Error('Serveur injoignable'); }
  const o = await r.json().catch(() => ({}));
  if(r.status === 401 && chemin !== 'connexion'){ fenetre.close(); connexion(); }
  if(!r.ok) throw new Error(o.erreur || 'Erreur ' + r.status);
  return o;
}
const essayer = f => async (...a) => { try{ await f(...a); }catch(e){ avis('⚠️ ' + e.message); } };
const btn = (t, f, classe) => el('button', { type: 'button', className: classe || '', onclick: essayer(f) }, t);
const champ = (nom, lib, val = '', props = {}) => { const id = 'c-' + nom; return el('div', {}, el('label', { htmlFor: id }, lib), el(props.zone ? 'textarea' : 'input', { id, name: nom, value: val, ...props, zone: null })); };
const kpi = (lib, val, note) => el('div', { className: 'kpi' }, el('span', {}, lib), el('b', {}, val), note && el('small', {}, note));
const tableau = (tetes, lignes) => el('div', { className: 'defile' }, el('table', {}, el('thead', {}, el('tr', {}, tetes.map(t => el('th', { className: t[0] === '#' ? 'n' : '', scope: 'col' }, t.replace('#', ''))))), el('tbody', {}, lignes)));
function formulaire(champs, texteOk, envoyer, autre){
  const err = el('p', { className: 'err', role: 'alert' }), ok = el('button', { className: 'principal' }, texteOk);
  return el('form', { onsubmit: async ev => { ev.preventDefault(); ok.disabled = true; err.textContent = ''; try{ await envoyer(Object.fromEntries(new FormData(ev.target))); }catch(e){ err.textContent = e.message; } ok.disabled = false; } }, champs, err, el('div', { className: 'actions' }, ok, autre));
}
function ouvrir(titre, ...contenu){ fenetre.replaceChildren(el('h2', {}, titre), ...contenu); if(!fenetre.open) fenetre.showModal(); }
const fermer = () => btn('Fermer', () => fenetre.close());

function connexion(){
  $('#barre').hidden = true;
  page.replaceChildren(el('div', { className: 'carte connexion' }, el('h1', {}, 'Kevmag Central'), el('p', { className: 'doux' }, 'Espace administrateur'),
    formulaire([champ('motDePasse', 'Mot de passe administrateur', '', { type: 'password', required: true, autocomplete: 'current-password', autofocus: true })], 'Se connecter', async d => { await api('connexion', 'POST', d); await route(); })));
}

/* ----- Accueil : les magasins ----- */
const tri = (a, b) => a.localeCompare(b, 'fr', { numeric: true });
async function accueil(){
  const { entreprises: l } = await api('entreprises'), s = f => l.reduce((t, e) => t + f(e), 0), corps = el('div'), q = el('input', { type: 'search', className: 'filtre', placeholder: 'Rechercher un magasin…', value: etat.q || '', oninput: () => { etat.q = q.value; dessiner(); } });
  q.setAttribute('aria-label', 'Rechercher un magasin');
  const tuile = e => el('a', { className: 'tuile', href: '#magasin/' + e.id }, el('h3', {}, e.nom),
    el('dl', {}, el('dt', {}, 'Ventes aujourd’hui'), el('dd', {}, usd(e.jour.usd)), el('dt', {}, 'Pièces en stock'), el('dd', {}, nb(e.stock.pieces)), el('dt', {}, 'Articles épuisés'), el('dd', {}, nb(e.stock.epuises))),
    e.licence !== 'active' && el('span', { className: 'puce ' + e.licence }, 'Abonnement ' + (e.licence === 'suspendue' ? 'suspendu' : 'expiré')), el('div', { className: 'doux petit' }, e.dernier ? 'Dernière donnée : ' + date(e.dernier) : 'Aucune donnée reçue'));
  const dessiner = () => {
    const m = q.value.toLowerCase(), v = l.filter(e => [e.nom, e.groupe, e.email, e.tel, e.contact].join(' ').toLowerCase().includes(m)), groupes = [...new Set(v.map(e => e.groupe))].sort((a, b) => !a - !b || tri(a, b));
    corps.replaceChildren(...(v.length ? groupes.flatMap(g => [groupes.some(Boolean) && el('h2', { className: 'groupe-titre' }, g || 'Autres magasins'), el('div', { className: 'tuiles' }, v.filter(e => e.groupe === g).sort((a, b) => tri(a.nom, b.nom)).map(tuile))]).filter(Boolean)
      : [el('p', { className: 'doux' }, l.length ? 'Aucun magasin ne correspond.' : 'Aucun magasin pour l’instant. Créez le premier : vous recevrez les accès à entrer dans son Kevmag.')]));
  };
  dessiner();
  return [el('div', { className: 'tete' }, el('h1', {}, 'Magasins'), btn('+ Nouveau magasin', nouvelle, 'principal')), l.length > 6 && q, corps,
    l.length > 1 && el('div', { className: 'kpis' }, kpi('Ventes aujourd’hui, tous les magasins', usd(s(e => e.jour.usd)), nb(s(e => e.jour.n)) + ' vente(s)'), kpi('Ventes du mois, tous les magasins', usd(s(e => e.mois.usd)), nb(s(e => e.mois.n)) + ' vente(s)'))];
}
const champsFiche = (e = {}) => el('div', { className: 'grille' }, champ('nom', 'Nom du magasin (ex. BIBWA)', e.nom, { required: true }), champ('groupe', 'Entreprise (le même nom pour tous ses magasins : leurs transferts se confirment entre eux)', e.groupe), champ('email', 'E-mail de connexion (un différent par magasin)', e.email, { type: 'email', required: true }), champ('contact', 'Nom du gérant', e.contact), champ('tel', 'Téléphone / WhatsApp', e.tel, { type: 'tel' }), champ('adresse', 'Adresse', e.adresse),
  champ('expire', 'Fin de l’abonnement (vide = sans limite)', e.expire, { type: 'date' }), champ('max_appareils', 'Nombre maximum d’appareils (0 = illimité)', e.max_appareils || 0, { type: 'number', min: 0 }), champ('notes', 'Notes (visibles par vous seul)', e.notes, { zone: true, rows: 2 }));
function nouvelle(){
  ouvrir('Nouveau magasin', formulaire([champsFiche(), champ('motDePasse', 'Mot de passe (vide = créé automatiquement)', '', { minLength: 8, autocomplete: 'off' })], 'Créer', async d => { const r = await api('entreprises', 'POST', d); acces(r.entreprise, r.motDePasse); route(); }, fermer()));
}
function acces(e, mdp){
  const cle = 'kc-adresse-app'; let base = 'https://kevconcept.github.io/Kevmag/'; try{ base = localStorage.getItem(cle) || base; }catch(x){}
  const adr = el('input', { value: base, type: 'url', id: 'c-app' }), bloc = el('div', { className: 'acces' }), wa = el('a', { className: 'btn principal', target: '_blank', rel: 'noopener' }, 'Envoyer sur WhatsApp');
  const maj = () => { try{ localStorage.setItem(cle, adr.value); }catch(x){}
    const lien = adr.value + '?serveur=' + encodeURIComponent(location.origin) + '&email=' + encodeURIComponent(e.email);
    bloc.textContent = `Votre application Kevmag – ${e.nom}\n\n1. Ouvrez ce lien : ${lien}\n2. Entrez votre mot de passe : ${mdp}\n3. Touchez « Activer et récupérer les données du compte ».\n\nServeur : ${location.origin}\nE-mail : ${e.email}`;
    wa.href = 'https://wa.me/' + e.tel.replace(/\D/g, '') + '?text=' + encodeURIComponent(bloc.textContent); };
  adr.addEventListener('input', maj); maj();
  ouvrir('Accès à envoyer à ' + e.nom, el('p', { className: 'doux' }, 'Le mot de passe n’est affiché que maintenant. S’il est perdu, il faudra en créer un nouveau.'), bloc,
    el('label', { htmlFor: 'c-app' }, 'Adresse de l’application Kevmag'), adr, el('div', { className: 'actions' }, wa, btn('Copier', async () => { await navigator.clipboard.writeText(bloc.textContent); avis('Accès copiés'); }), fermer()));
}

/* ----- Un magasin ----- */
const COLL = { produits: 'Articles', ventes: 'Ventes', acomptes: 'Acomptes', echanges: 'Échanges', entrees: 'Entrées', transferts: 'Transferts', depenses: 'Dépenses' };
const ONGLETS = { stock: 'Stock réel', mouvements: 'Mouvements', ventes: 'Ventes', donnees: 'Toutes les données', fiche: 'Fiche et accès' };
const TYPES = { vente: 'Ventes', usine: 'Entrées de l’usine', 'transfert reçu': 'Transferts reçus', 'transfert envoyé': 'Transferts envoyés', 'échange': 'Échanges', acompte: 'Acomptes' };
const signe = n => el('span', { className: n < 0 ? 'moins' : 'plus' }, (n > 0 ? '+' : n < 0 ? '−' : '') + nb(Math.abs(n)));
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ilYA = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PERIODES = { 'Aujourd’hui': () => [ilYA(0), ilYA(0)], 'Hier': () => [ilYA(1), ilYA(1)], '7 jours': () => [ilYA(6), ilYA(0)], 'Ce mois': () => [ilYA(0).slice(0, 8) + '01', ilYA(0)], 'Tout': () => ['', ''] };
const choix = (l, actif, f) => el('div', { className: 'onglets' }, l.map(([k, lib]) => { const b = btn(lib, () => f(k)); b.setAttribute('aria-pressed', k === actif); return b; }));
// Champ de recherche conservé à l'écran pendant que la liste se met à jour
function recherche(lib, maj){ let t; const q = el('input', { type: 'search', className: 'filtre', placeholder: lib, value: etat.q || '' }); q.setAttribute('aria-label', lib); q.addEventListener('input', () => { etat.q = q.value; etat.debut = 0; clearTimeout(t); t = setTimeout(essayer(maj), 250); }); return q; }
const pages = (r, maj) => r.total > 100 && el('div', { className: 'actions' }, etat.debut > 0 && btn('← Précédent', () => { etat.debut -= 100; return maj(); }), el('span', { className: 'doux' }, `${etat.debut + 1} à ${etat.debut + r.lignes.length} sur ${nb(r.total)}`), etat.debut + 100 < r.total && btn('Suivant →', () => { etat.debut += 100; return maj(); }));
const dejaPlein = n => n.filter(x => x != null && x !== false);

async function pageMagasin(id, onglet){
  const { entreprise: e, appareils } = await api('entreprises/' + id), corps = el('div');
  await ({ stock: vueStock, mouvements: vueMouvements, ventes: vueVentes, donnees: vueDonnees, fiche: vueFiche })[onglet](e, corps, appareils);
  return [el('div', { className: 'tete' }, el('a', { className: 'btn', href: '#', 'aria-label': 'Retour aux magasins' }, '←'), el('h1', {}, e.nom), e.licence !== 'active' && el('span', { className: 'puce ' + e.licence }, e.licence), el('span', { className: 'doux petit' }, e.dernier ? 'Dernière donnée reçue : ' + date(e.dernier) : 'Aucune donnée reçue')),
    el('nav', { className: 'menu', 'aria-label': 'Rubriques du magasin' }, Object.entries(ONGLETS).map(([k, lib]) => el('a', { href: `#magasin/${id}/${k}`, 'aria-current': k === onglet ? 'page' : null }, lib))), corps];
}
async function vueStock(e, corps){
  const haut = el('div'), liste = el('div'); let produits = [];
  const dessiner = () => {
    const mots = (etat.q || '').toLowerCase().split(/\s+/).filter(Boolean), f = etat.f || '', compte = x => produits.filter(p => p.etat === x).length;
    const v = produits.filter(p => (!f || p.etat === f) && mots.every(m => `${p.nom} ${p.cat} ${p.gamme}`.toLowerCase().includes(m)));
    haut.replaceChildren(el('div', { className: 'kpis' }, kpi('Pièces en stock', nb(produits.reduce((s, p) => s + Math.max(0, p.stock), 0)), nb(produits.length) + ' article(s)'), kpi('Épuisés', nb(compte('épuisé'))), kpi('Stock bas', nb(compte('bas'))), kpi('Vendus, à livrer', nb(produits.reduce((s, p) => s + Math.max(0, -p.stock), 0)), 'pièce(s)')),
      choix([['', 'Tous'], ['bas', 'Stock bas'], ['épuisé', 'Épuisés'], ['à livrer', 'À livrer']], f, k => { etat.f = k; dessiner(); }));
    liste.replaceChildren(v.length ? tableau(['Article', '#Prix', '#Stock', ''], [...new Set(v.map(p => p.cat))].flatMap(c => { const l = v.filter(p => p.cat === c); return [el('tr', { className: 'cat' }, el('td', { colSpan: 2 }, c), el('td', { className: 'n' }, nb(l.reduce((s, p) => s + p.stock, 0))), el('td')), ...l.map(p => el('tr', {},
      el('td', {}, el('button', { className: 'lien', title: 'Voir les mouvements de cet article', onclick: () => { reprise = { pid: p.id, article: p.nom, periode: 'Tout' }; location.hash = `magasin/${e.id}/mouvements`; } }, p.nom)), el('td', { className: 'n' }, nb(p.prix) + ' ' + e.devise), el('td', { className: 'n' }, el('b', {}, nb(p.stock))), el('td', {}, p.etat && el('span', { className: 'puce ' + ({ bas: 'bas', 'épuisé': 'epuise', 'à livrer': 'livrer' })[p.etat] }, p.etat))))]; }))
      : el('p', { className: 'doux' }, produits.length ? 'Aucun article ne correspond.' : 'Ce magasin n’a pas encore envoyé d’articles.'));
  };
  const maj = async () => { produits = (await api(`entreprises/${e.id}/magasin/stock`)).produits; dessiner(); };
  await maj(); corps.append(haut, el('section', { className: 'carte' }, recherche('Rechercher un article…', dessiner), liste));
}
// Barre de dates commune aux mouvements et aux ventes
function periode(maj){
  if(!etat.periode && !etat.du) etat.periode = '7 jours';
  const boite = el('div', { className: 'dates' }), dessiner = () => {
    if(etat.periode) [etat.du, etat.au] = PERIODES[etat.periode]();
    const d = (k, lib) => { const i = el('input', { type: 'date', value: etat[k], onchange: () => { etat[k] = i.value; etat.periode = ''; etat.debut = 0; dessiner(); essayer(maj)(); } }); i.setAttribute('aria-label', lib); return i; };
    boite.replaceChildren(choix(Object.keys(PERIODES).map(k => [k, k]), etat.periode, k => { etat.periode = k; etat.debut = 0; dessiner(); return maj(); }), el('span', { className: 'doux' }, 'du'), d('du', 'Date de début'), el('span', { className: 'doux' }, 'au'), d('au', 'Date de fin'));
  };
  dessiner(); return boite;
}
const demande = (e, quoi, plus = {}) => { if(etat.periode) [etat.du, etat.au] = PERIODES[etat.periode](); return api(`entreprises/${e.id}/magasin/${quoi}?` + new URLSearchParams({ du: etat.du, au: etat.au, q: etat.q || '', debut: etat.debut || 0, ...plus })); };
const chargeur = f => { let tour = 0; return async () => { const n = ++tour; await f(() => n === tour); }; };   // une réponse en retard n'écrase pas la plus récente
async function vueMouvements(e, corps){
  etat.debut = etat.debut || 0; const haut = el('div'), liste = el('div');
  const maj = chargeur(async actuel => {
    const r = await demande(e, 'mouvements', { type: etat.f || '', pid: etat.pid || '' }); if(!actuel()) return;
    const t = Object.values(r.types), s = k => t.reduce((x, y) => x + y[k], 0);
    haut.replaceChildren(el('div', { className: 'kpis' }, kpi('Pièces entrées', nb(s('entrees'))), kpi('Pièces sorties', nb(s('sorties')))), choix([['', 'Tous'], ...Object.entries(TYPES)], etat.f || '', k => { etat.f = k; etat.debut = 0; return maj(); }));
    liste.replaceChildren(...dejaPlein([r.lignes.length ? tableau(['Date', 'Mouvement', 'Article', '#Quantité', 'N°', 'Détail'], r.lignes.map(x => el('tr', {}, el('td', {}, date(x.date)), el('td', {}, x.type === 'usine' ? 'Entrée de l’usine' : x.type[0].toUpperCase() + x.type.slice(1)), el('td', {}, x.nom), el('td', { className: 'n' }, signe(x.qte)), el('td', {}, x.ref), el('td', { className: 'doux' }, x.detail)))) : el('p', { className: 'doux' }, 'Aucun mouvement sur cette période.'), pages(r, maj)]));
  });
  corps.append(...dejaPlein([etat.pid && el('div', { className: 'tete' }, el('b', {}, 'Article : ' + etat.article), btn('Voir tous les articles', () => { etat.pid = ''; return route(true); })), periode(maj), haut, el('section', { className: 'carte' }, recherche('Rechercher un article, un client, un numéro…', maj), liste)]));
  await maj();
}
async function vueVentes(e, corps){
  etat.debut = etat.debut || 0; const haut = el('div'), liste = el('div');
  const maj = chargeur(async actuel => {
    const r = await demande(e, 'ventes'); if(!actuel()) return; const s = r.somme, recu = x => [x.$ && usd(x.$), x.FC && nb(x.FC) + ' FC'].filter(Boolean).join(' + ') || '—';
    haut.replaceChildren(el('div', { className: 'kpis' }, kpi('Total des ventes', usd(s.usd), nb(r.total) + ' vente(s)' + (s.sansTaux ? ` · ${s.sansTaux} en FC sans taux, non comptée(s)` : '')), kpi('Pièces vendues', nb(s.pieces)), kpi('Payé en dollars', usd(s.recu.$)), kpi('Payé en francs', nb(s.recu.FC) + ' FC')));
    liste.replaceChildren(...dejaPlein([r.lignes.length ? tableau(['Date', 'Reçu', 'Client', 'Articles', '#Total', '#Payé', 'Paiement'], r.lignes.map(v => el('tr', {}, el('td', {}, date(v.date)), el('td', {}, v.num), el('td', {}, v.client || '—'), el('td', {}, v.lignes.map(l => el('div', {}, `${nb(l.qte)} × ${l.nom}`))), el('td', { className: 'n' }, el('b', {}, nb(v.total) + ' ' + v.devise)), el('td', { className: 'n' }, recu(v.paye)), el('td', {}, v.paiement || '—')))) : el('p', { className: 'doux' }, 'Aucune vente sur cette période.'), pages(r, maj)]));
  });
  corps.append(periode(maj), haut, el('section', { className: 'carte' }, recherche('Rechercher un client, un article, un reçu…', maj), liste)); await maj();
}
async function vueDonnees(e, corps){
  etat.debut = etat.debut || 0; etat.f = etat.f || 'ventes'; const haut = el('div'), liste = el('div');
  const maj = chargeur(async actuel => {
    const r = await api(`entreprises/${e.id}/donnees/${etat.f}?` + new URLSearchParams({ debut: etat.debut, q: etat.q || '' })); if(!actuel()) return;
    haut.replaceChildren(choix(Object.entries(COLL).map(([c, lib]) => [c, `${lib} (${nb(e.nombres[c])})`]), etat.f, k => { etat.f = k; etat.debut = 0; return maj(); }));
    liste.replaceChildren(...dejaPlein([r.lignes.length ? lignes(etat.f, r.lignes) : el('p', { className: 'doux' }, 'Aucune donnée ici.'), pages(r, maj)]));
  });
  corps.append(el('section', { className: 'carte' }, el('div', { className: 'tete' }, el('p', { className: 'doux' }, 'Tout ce que le serveur conserve, y compris les éléments supprimés dans Kevmag (barrés).'), el('a', { className: 'btn', href: `/admin/api/entreprises/${e.id}/export`, download: '' }, 'Exporter les données')), haut, recherche('Rechercher dans ces données…', maj), liste)); await maj();
}
async function vueFiche(e, corps, appareils){
  const u = 'entreprises/' + e.id;
  corps.append(...dejaPlein([
    el('section', { className: 'carte' }, el('h2', {}, 'Fiche et abonnement'), formulaire([champsFiche(e)], 'Enregistrer', async d => { await api(u, 'PUT', d); await route(true); avis('Fiche enregistrée'); })),
    el('section', { className: 'carte' }, el('h2', {}, 'Appareils'), appareils.length ? tableau(['Appareil', 'Connecté depuis', 'Vu', ''], appareils.map(a => el('tr', {}, el('td', {}, a.nom || 'Appareil'), el('td', {}, date(a.cree)), el('td', {}, date(a.vu)), el('td', {}, btn('Déconnecter', async () => { if(!confirm('Déconnecter cet appareil ? Il faudra le mot de passe pour le reconnecter.')) return; await api(`${u}/appareils/${a.id}`, 'DELETE'); await route(true); }, 'danger'))))) : el('p', { className: 'doux' }, 'Aucun appareil connecté pour l’instant.')),
    el('section', { className: 'carte' }, el('h2', {}, 'Accès'), el('p', { className: 'doux' }, 'Suspendre arrête la synchronisation. Le magasin peut continuer à vendre sur ses appareils ; ses données seront envoyées après la réactivation.'), el('div', { className: 'actions' },
      btn(e.actif ? 'Suspendre' : 'Réactiver', async () => { if(e.actif && !confirm('Suspendre ' + e.nom + ' ?')) return; await api(u + '/etat', 'POST', { actif: !e.actif }); await route(true); }, e.actif ? 'danger' : 'principal'),
      btn('Créer un nouveau mot de passe', async () => { if(!confirm('Tous les appareils de ' + e.nom + ' seront déconnectés et devront entrer le nouveau mot de passe. Continuer ?')) return; const r = await api(u + '/mot-de-passe', 'POST'); await route(true); acces(e, r.motDePasse); }),
      btn('Supprimer le magasin', () => ouvrir('Supprimer ' + e.nom + ' ?', el('p', {}, 'Toutes ses données seront effacées du serveur. Une sauvegarde complète est faite juste avant.'), formulaire([champ('confirmer', 'Tapez le nom exact : ' + e.nom, '', { required: true, autocomplete: 'off' })], 'Supprimer définitivement', async d => { await api(u, 'DELETE', d); fenetre.close(); location.hash = ''; avis('Magasin supprimé'); }, fermer())), 'danger')),
      e.licence === 'expirée' && el('p', { className: 'err' }, 'L’abonnement a expiré : changez la date de fin dans la fiche pour rouvrir l’accès.'))]));
}
function lignes(c, l){
  const art = x => (Array.isArray(x.lignes) ? x.lignes : []).map(i => `${i.qte ?? ''} × ${i.nom ?? ''}`).join(', '), dev = x => x.devise || x.dev || '$';
  const cl = x => ({ className: x.supprime ? 'suppr' : '', title: x.supprime ? 'Supprimé dans Kevmag le ' + date(x.modifie) : '' });
  const detail = x => el('td', {}, btn('Voir', () => ouvrir('Détail', el('pre', { className: 'acces' }, JSON.stringify(x, null, 2)), el('div', { className: 'actions' }, fermer()))));
  if(c === 'produits') return tableau(['Article', 'Catégorie', '#Prix', '#Stock', ''], l.map(x => el('tr', cl(x), el('td', {}, String(x.nom ?? '')), el('td', {}, String(x.cat ?? '')), el('td', { className: 'n' }, nb(x.prix)), el('td', { className: 'n' }, nb(x.stock)), detail(x))));
  if(c === 'ventes') return tableau(['Date', '#Reçu', 'Client', 'Articles', '#Total', ''], l.map(x => el('tr', cl(x), el('td', {}, date(x.date)), el('td', { className: 'n' }, String(x.num ?? '')), el('td', {}, String(x.client || '—')), el('td', {}, art(x)), el('td', { className: 'n' }, nb(x.total) + ' ' + dev(x)), detail(x))));
  return tableau(['Date', 'Description', ''], l.map(x => el('tr', cl(x), el('td', {}, date(x.date)), el('td', {}, [x.motif, x.client, x.nom, x.magasin, art(x)].filter(v => typeof v === 'string' && v).join(' · ') || '—'), detail(x))));
}

/* ----- Sauvegardes, mot de passe, journal ----- */
async function systeme(){
  const [{ sauvegardes: s }, { journal: j }] = await Promise.all([api('sauvegardes'), api('journal')]);
  return [el('div', { className: 'tete' }, el('h1', {}, 'Sauvegardes et sécurité')),
    el('section', { className: 'carte' }, el('h2', {}, 'Sauvegardes du serveur'), el('p', { className: 'doux' }, 'Une copie complète est faite chaque jour ; les 30 dernières sont gardées sur le serveur. Téléchargez-en une régulièrement et gardez-la ailleurs : elle contient les données de tous les magasins.'), btn('Sauvegarder maintenant', async () => { await api('sauvegardes', 'POST'); await route(true); avis('Sauvegarde faite'); }, 'principal'),
      tableau(['Date', '#Taille', ''], s.map(x => el('tr', {}, el('td', {}, date(x.date)), el('td', { className: 'n' }, taille(x.octets)), el('td', {}, el('a', { className: 'btn', href: '/admin/api/sauvegardes/' + x.nom, download: x.nom }, 'Télécharger')))))),
    el('section', { className: 'carte' }, el('h2', {}, 'Mot de passe administrateur'), formulaire([el('div', { className: 'grille' }, champ('ancien', 'Mot de passe actuel', '', { type: 'password', required: true, autocomplete: 'current-password' }), champ('nouveau', 'Nouveau (10 caractères ou plus)', '', { type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }))], 'Changer', async d => { await api('mot-de-passe', 'POST', d); await route(true); avis('Mot de passe changé'); })),
    el('section', { className: 'carte' }, el('h2', {}, 'Journal'), tableau(['Date', 'Magasin', 'Événement'], j.map(x => el('tr', {}, el('td', {}, date(x.date)), el('td', {}, x.nom || '—'), el('td', {}, x.texte)))))];
}
/* ----- Navigation : l'adresse (#magasin/…) suit la page, le bouton Retour du téléphone marche -----
   « etat » garde la recherche, les filtres et la période de la page affichée. */
let etat = {}, reprise = null, tourPage = 0;
async function route(garder){
  const n = ++tourPage, [quoi, id, onglet] = location.hash.slice(1).split('/');
  const { du, au, periode: per } = etat, y = scrollY; if(garder !== true) etat = reprise || { du, au, periode: per };   // la période reste la même d'un onglet à l'autre
  reprise = null;
  try{
    const contenu = await (quoi === 'magasin' && id ? pageMagasin(id, ONGLETS[onglet] ? onglet : 'stock') : quoi === 'systeme' ? systeme() : accueil());
    if(n !== tourPage) return;
    $('#barre').hidden = false; const cotes = garder === true ? [...page.querySelectorAll('.defile, .menu')].map(x => x.scrollLeft) : [];
    page.replaceChildren(...dejaPlein(contenu)); page.querySelectorAll('.defile, .menu').forEach((x, i) => { x.scrollLeft = cotes[i] || 0; }); scrollTo(0, garder === true ? y : 0);
  }catch(e){ if(n !== tourPage || !$('.connexion')) avis('⚠️ ' + e.message); if(!page.children.length) page.replaceChildren(el('div', { className: 'carte' }, el('p', {}, e.message), btn('Réessayer', () => route()))); }
}
addEventListener('hashchange', () => { fenetre.close(); route(); });
document.querySelectorAll('[data-aller]').forEach(b => b.addEventListener('click', () => { if(location.hash.slice(1) === b.dataset.aller) route(); else location.hash = b.dataset.aller; }));
$('#sortir').addEventListener('click', essayer(async () => { await api('deconnexion', 'POST'); connexion(); }));
// Les chiffres se mettent à jour tout seuls, sauf pendant une saisie
setInterval(() => {
  if(document.hidden || fenetre.open || $('.connexion') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  const [quoi, , onglet] = location.hash.slice(1).split('/'); if(quoi !== 'systeme' && onglet !== 'fiche') route(true);
}, 15000);
route();
