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
    formulaire([champ('motDePasse', 'Mot de passe administrateur', '', { type: 'password', required: true, autocomplete: 'current-password', autofocus: true })], 'Se connecter', async d => { await api('connexion', 'POST', d); await entreprises(); })));
}

/* ----- Liste des entreprises ----- */
async function entreprises(){
  const { entreprises: l } = await api('entreprises'); $('#barre').hidden = false;
  const s = f => l.reduce((t, e) => t + f(e), 0), corps = el('div'), q = el('input', { type: 'search', placeholder: 'Rechercher une entreprise…', oninput: () => dessiner() }); q.setAttribute('aria-label', 'Rechercher une entreprise');
  const dessiner = () => {
    const m = q.value.toLowerCase(), v = l.filter(e => (e.nom + ' ' + e.email + ' ' + e.tel + ' ' + e.contact).toLowerCase().includes(m));
    corps.replaceChildren(v.length ? tableau(['Entreprise', 'Abonnement', '#Ventes aujourd’hui', '#Ventes du mois', '#Articles', '#Appareils', 'Dernière donnée reçue'], v.map(e => el('tr', {},
      el('td', {}, el('button', { className: 'lien', onclick: essayer(() => fiche(e.id)) }, e.nom), el('div', { className: 'doux petit' }, e.email)),
      el('td', {}, el('span', { className: 'puce ' + e.licence }, e.licence), el('div', { className: 'doux petit' }, e.expire ? 'jusqu’au ' + jour(e.expire) : 'sans limite')),
      el('td', { className: 'n' }, usd(e.jour.usd), el('div', { className: 'doux petit' }, nb(e.jour.n) + ' vente(s)')), el('td', { className: 'n' }, usd(e.mois.usd), el('div', { className: 'doux petit' }, nb(e.mois.n) + ' vente(s)')),
      el('td', { className: 'n' }, nb(e.nombres.produits)), el('td', { className: 'n' }, nb(e.appareils)), el('td', {}, date(e.dernier)))))
      : el('p', { className: 'doux' }, l.length ? 'Aucune entreprise ne correspond.' : 'Aucune entreprise pour l’instant. Créez la première : vous recevrez les accès à lui envoyer.'));
  };
  dessiner();
  page.replaceChildren(el('div', { className: 'tete' }, el('h1', {}, 'Entreprises'), btn('+ Nouvelle entreprise', nouvelle, 'principal')),
    el('div', { className: 'kpis' }, kpi('Abonnements actifs', nb(l.filter(e => e.licence === 'active').length), 'sur ' + l.length), kpi('Appareils connectés', nb(s(e => e.appareils))), kpi('Ventes aujourd’hui', usd(s(e => e.jour.usd)), nb(s(e => e.jour.n)) + ' vente(s)'), kpi('Ventes du mois', usd(s(e => e.mois.usd)), nb(s(e => e.mois.n)) + ' vente(s)')),
    el('div', { className: 'carte' }, q, corps));
}
const champsFiche = (e = {}) => el('div', { className: 'grille' }, champ('nom', 'Nom de l’entreprise', e.nom, { required: true }), champ('email', 'E-mail de connexion', e.email, { type: 'email', required: true }), champ('contact', 'Nom du gérant', e.contact), champ('tel', 'Téléphone / WhatsApp', e.tel, { type: 'tel' }), champ('adresse', 'Adresse', e.adresse),
  champ('expire', 'Fin de l’abonnement (vide = sans limite)', e.expire, { type: 'date' }), champ('max_appareils', 'Nombre maximum d’appareils (0 = illimité)', e.max_appareils || 0, { type: 'number', min: 0 }), champ('notes', 'Notes (visibles par vous seul)', e.notes, { zone: true, rows: 2 }));
function nouvelle(){
  ouvrir('Nouvelle entreprise', formulaire([champsFiche(), champ('motDePasse', 'Mot de passe (vide = créé automatiquement)', '', { minLength: 8, autocomplete: 'off' })], 'Créer', async d => { const r = await api('entreprises', 'POST', d); acces(r.entreprise, r.motDePasse); entreprises(); }, fermer()));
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

/* ----- Fiche d'une entreprise ----- */
const COLL = { produits: 'Articles', ventes: 'Ventes', acomptes: 'Acomptes', echanges: 'Échanges', entrees: 'Entrées', transferts: 'Transferts', depenses: 'Dépenses' };
async function fiche(id){
  const { entreprise: e, appareils } = await api('entreprises/' + id), u = 'entreprises/' + id, ouverte = e.licence === 'active';
  const donnees = el('div'), onglets = el('div', { className: 'onglets' }), q = el('input', { type: 'search', placeholder: 'Rechercher dans ces données…' }); q.setAttribute('aria-label', 'Rechercher dans ces données');
  let coll = 'ventes', tour = 0, t;
  const voir = async (debut = 0) => {
    const n = ++tour, r = await api(`${u}/donnees/${coll}?debut=${debut}&q=${encodeURIComponent(q.value)}`); if(n !== tour) return;
    onglets.replaceChildren(...Object.entries(COLL).map(([c, lib]) => { const b = btn(`${lib} (${nb(e.nombres[c])})`, () => { coll = c; q.value = ''; return voir(); }); b.setAttribute('aria-pressed', c === coll); return b; }));
    donnees.replaceChildren(r.lignes.length ? lignes(coll, r.lignes) : el('p', { className: 'doux' }, 'Aucune donnée ici.'),
      r.total > 100 && el('div', { className: 'actions' }, debut > 0 && btn('← Précédent', () => voir(debut - 100)), el('span', { className: 'doux' }, `${debut + 1} à ${debut + r.lignes.length} sur ${nb(r.total)}`), debut + 100 < r.total && btn('Suivant →', () => voir(debut + 100))) || '');
  };
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(essayer(() => voir()), 250); });
  page.replaceChildren(
    el('div', { className: 'tete' }, btn('←', entreprises), el('h1', {}, e.nom), el('span', { className: 'puce ' + e.licence }, e.licence), el('a', { className: 'btn', href: '/admin/api/' + u + '/export', download: '' }, 'Exporter ses données')),
    el('div', { className: 'kpis' }, kpi('Ventes aujourd’hui', usd(e.jour.usd), nb(e.jour.n) + ' vente(s)'), kpi('Ventes du mois', usd(e.mois.usd), nb(e.mois.n) + ' vente(s)' + (e.mois.sansTaux ? ` · ${e.mois.sansTaux} en FC sans taux, non comptée(s)` : '')), kpi('Dernière donnée reçue', date(e.dernier)), kpi('Espace utilisé', taille(e.octets))),
    el('section', { className: 'carte' }, el('h2', {}, 'Données conservées'), onglets, q, donnees),
    el('section', { className: 'carte' }, el('h2', {}, 'Appareils'), appareils.length ? tableau(['Appareil', 'Connecté depuis', 'Vu', ''], appareils.map(a => el('tr', {}, el('td', {}, a.nom || 'Appareil'), el('td', {}, date(a.cree)), el('td', {}, date(a.vu)), el('td', {}, btn('Déconnecter', async () => { if(!confirm('Déconnecter cet appareil ? Il faudra le mot de passe pour le reconnecter.')) return; await api(`${u}/appareils/${a.id}`, 'DELETE'); await fiche(id); }, 'danger'))))) : el('p', { className: 'doux' }, 'Aucun appareil connecté pour l’instant.')),
    el('section', { className: 'carte' }, el('h2', {}, 'Fiche et abonnement'), formulaire([champsFiche(e)], 'Enregistrer', async d => { await api(u, 'PUT', d); await fiche(id); avis('Fiche enregistrée'); })),
    el('section', { className: 'carte' }, el('h2', {}, 'Accès'), el('p', { className: 'doux' }, 'Suspendre arrête la synchronisation. L’entreprise peut continuer à vendre sur ses appareils ; ses données seront envoyées après la réactivation.'), el('div', { className: 'actions' },
      btn(e.actif ? 'Suspendre' : 'Réactiver', async () => { if(e.actif && !confirm('Suspendre ' + e.nom + ' ?')) return; await api(u + '/etat', 'POST', { actif: !e.actif }); await fiche(id); }, e.actif ? 'danger' : 'principal'),
      btn('Créer un nouveau mot de passe', async () => { if(!confirm('Tous les appareils de ' + e.nom + ' seront déconnectés et devront entrer le nouveau mot de passe. Continuer ?')) return; const r = await api(u + '/mot-de-passe', 'POST'); await fiche(id); acces(e, r.motDePasse); }),
      btn('Supprimer l’entreprise', () => ouvrir('Supprimer ' + e.nom + ' ?', el('p', {}, 'Toutes ses données seront effacées du serveur. Une sauvegarde complète est faite juste avant.'), formulaire([champ('confirmer', 'Tapez le nom exact : ' + e.nom, '', { required: true, autocomplete: 'off' })], 'Supprimer définitivement', async d => { await api(u, 'DELETE', d); fenetre.close(); await entreprises(); avis('Entreprise supprimée'); }, fermer())), 'danger')),
      !ouverte && e.actif ? el('p', { className: 'err' }, 'L’abonnement a expiré : changez la date de fin dans la fiche pour rouvrir l’accès.') : ''));
  scrollTo(0, 0); await voir();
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
  page.replaceChildren(el('div', { className: 'tete' }, el('h1', {}, 'Sauvegardes et sécurité')),
    el('section', { className: 'carte' }, el('h2', {}, 'Sauvegardes du serveur'), el('p', { className: 'doux' }, 'Une copie complète est faite chaque jour ; les 30 dernières sont gardées sur le serveur. Téléchargez-en une régulièrement et gardez-la ailleurs : elle contient les données de toutes les entreprises.'), btn('Sauvegarder maintenant', async () => { await api('sauvegardes', 'POST'); await systeme(); avis('Sauvegarde faite'); }, 'principal'),
      tableau(['Date', '#Taille', ''], s.map(x => el('tr', {}, el('td', {}, date(x.date)), el('td', { className: 'n' }, taille(x.octets)), el('td', {}, el('a', { className: 'btn', href: '/admin/api/sauvegardes/' + x.nom, download: x.nom }, 'Télécharger')))))),
    el('section', { className: 'carte' }, el('h2', {}, 'Mot de passe administrateur'), formulaire([el('div', { className: 'grille' }, champ('ancien', 'Mot de passe actuel', '', { type: 'password', required: true, autocomplete: 'current-password' }), champ('nouveau', 'Nouveau (10 caractères ou plus)', '', { type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }))], 'Changer', async d => { await api('mot-de-passe', 'POST', d); await systeme(); avis('Mot de passe changé'); })),
    el('section', { className: 'carte' }, el('h2', {}, 'Journal'), tableau(['Date', 'Entreprise', 'Événement'], j.map(x => el('tr', {}, el('td', {}, date(x.date)), el('td', {}, x.nom || '—'), el('td', {}, x.texte))))));
}
document.querySelector('[data-aller=entreprises]').addEventListener('click', essayer(entreprises));
document.querySelector('[data-aller=systeme]').addEventListener('click', essayer(systeme));
$('#sortir').addEventListener('click', essayer(async () => { await api('deconnexion', 'POST'); connexion(); }));
entreprises().catch(e => { if($('#barre').hidden && !page.children.length) connexion(); });
