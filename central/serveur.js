// Kevmag Central – serveur qui conserve les données de chaque Kevmag vendu aux entreprises.
//   /api/…    : les applications Kevmag (jeton par appareil)
//   /admin/…  : votre tableau de bord (mot de passe administrateur)
// Aucune dépendance à installer : Node.js 22.13 ou plus récent suffit.
'use strict';
process.env.TZ = process.env.TZ || 'Africa/Kinshasa';   // « aujourd'hui » dans les chiffres du tableau de bord
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const magasin = require('./magasin.js');
const { ouvrir, hacher, verifier, empreinte, nouveauJeton, motDePasse, Refus } = require('./base.js');

const TAILLE_MAX = 25 * 1024 * 1024;
const COLLECTIONS = ['produits', 'ventes', 'acomptes', 'echanges', 'entrees', 'transferts', 'depenses'];
const jourLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function creerServeur({ dossier, adminMdp, proxy = false, attente = 25000, garder = 30, dire = console.log }){
  const base = ouvrir(dossier), { q } = base;
  const dossierSauv = path.join(dossier, 'sauvegardes');
  fs.mkdirSync(dossierSauv, { recursive: true });
  const pageAdmin = fs.readFileSync(path.join(__dirname, 'admin.html'));
  const scriptAdmin = fs.readFileSync(path.join(__dirname, 'admin.js'));

  if(!base.reglage('admin')){
    const m = adminMdp || motDePasse(16);
    base.poserReglage('admin', await hacher(m));
    if(!adminMdp) dire(`\n  Mot de passe administrateur (affiché une seule fois) : ${m}\n`);
  }

  /* ----- Petits outils ----- */
  const ip = req => proxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress;
  // Après trop d'échecs, on bloque 15 minutes
  const echecs = new Map();
  const freiner = (cles, max) => { for(const c of cles){ const e = echecs.get(c); if(e && e.fin > Date.now() && e.n >= max) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.', 'trop-essais'); } };
  const echec = cles => { for(const c of cles){ const e = echecs.get(c); if(e && e.fin > Date.now()) e.n++; else echecs.set(c, { n: 1, fin: Date.now() + 15 * 60000 }); } };
  const texte = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);

  function lireCorps(req){
    return new Promise((ok, ko) => {
      const l = []; let n = 0;
      req.on('data', b => { n += b.length; if(n > TAILLE_MAX){ ko(new Refus(413, 'Envoi trop volumineux')); req.resume(); l.length = 0; } else l.push(b); });
      req.on('end', () => { if(!n) return ok({}); try{ const o = JSON.parse(Buffer.concat(l).toString('utf8')); if(!o || typeof o !== 'object') throw 0; ok(o); }catch(e){ ko(new Refus(400, 'Demande illisible')); } });
      req.on('error', ko);
    });
  }
  function repondre(req, res, statut, corps, entetes = {}){
    if(res.writableEnded || res.destroyed) return;
    let b = Buffer.from(JSON.stringify(corps));
    const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...entetes };
    if(b.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')){ b = zlib.gzipSync(b); h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = b.length; res.writeHead(statut, h); res.end(b);
  }

  /* ----- Applications Kevmag ----- */
  function etatLicence(e){
    if(!e.actif) return 'suspendue';
    if(e.expire && e.expire < jourLocal(new Date())) return 'expirée';
    return 'active';
  }
  function exigerLicence(e){
    const s = etatLicence(e);
    if(s !== 'active') throw new Refus(403, `Abonnement Kevmag ${s === 'suspendue' ? 'suspendu' : 'expiré'} : contactez votre fournisseur. Vos données restent sur l’appareil.`, 'licence');
  }
  function authAppareil(req){
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    const a = m && q('SELECT * FROM appareils WHERE jeton=?').get(empreinte(m[1]));
    if(!a) throw new Refus(401, 'Reconnectez cet appareil (mot de passe)', 'unauthenticated');
    const e = q('SELECT * FROM entreprises WHERE id=?').get(a.entreprise);
    exigerLicence(e);
    if(Date.now() - Date.parse(a.vu) > 60000) q('UPDATE appareils SET vu=? WHERE entreprise=? AND id=?').run(new Date().toISOString(), e.id, a.id);
    return { e, a };
  }
  // Appareils qui attendent un changement de leur entreprise (réception en direct)
  const attentes = new Map();
  const reveiller = ent => { const s = attentes.get(ent); if(s) for(const f of [...s]) f(); };
  function attendre(ent, req, res){
    return new Promise(ok => {
      const s = attentes.get(ent) || attentes.set(ent, new Set()).get(ent);
      const fin = () => { clearTimeout(t); s.delete(fin); if(!s.size && attentes.get(ent) === s) attentes.delete(ent); res.off('close', fin); ok(); };
      const t = setTimeout(fin, attente);
      s.add(fin); res.on('close', fin);
    });
  }

  async function api(req, res, chemin, corps){
    if(chemin === '/api/etat' && req.method === 'GET') return { ok: true, service: 'kevmag-central' };

    if(chemin === '/api/connexion' && req.method === 'POST'){
      const email = texte(corps.email).toLowerCase(), appareil = texte(corps.appareil, 60);
      const cles = ['c:' + email + '|' + ip(req)], cleIp = ['cip:' + ip(req)];
      freiner(cles, 8); freiner(cleIp, 60);
      if(!appareil) throw new Refus(400, 'Appareil inconnu');
      const e = q('SELECT * FROM entreprises WHERE email=?').get(email);
      if(!await verifier(corps.motDePasse || '', e && e.mdp)){ echec(cles); echec(cleIp); throw new Refus(401, 'E-mail ou mot de passe incorrect', 'auth/wrong-password'); }
      echecs.delete(cles[0]);
      exigerLicence(e);
      const connu = q('SELECT 1 FROM appareils WHERE entreprise=? AND id=?').get(e.id, appareil);
      if(!connu && e.max_appareils > 0 && q('SELECT COUNT(*) AS n FROM appareils WHERE entreprise=?').get(e.id).n >= e.max_appareils)
        throw new Refus(403, `Nombre d’appareils autorisés atteint (${e.max_appareils}). Contactez votre fournisseur.`, 'licence');
      const jeton = nouveauJeton(), m = new Date().toISOString();
      q(`INSERT INTO appareils (id, entreprise, nom, jeton, cree, vu) VALUES (?,?,?,?,?,?)
         ON CONFLICT (entreprise, id) DO UPDATE SET jeton=excluded.jeton, nom=excluded.nom, vu=excluded.vu`).run(appareil, e.id, texte(corps.nomAppareil, 90), empreinte(jeton), m, m);
      if(!connu) base.journal('Nouvel appareil connecté : ' + texte(corps.nomAppareil, 90), e.id);
      return { jeton, entreprise: e.id, nom: e.nom };
    }

    // Codes d'installation : sans compte, mais il faut connaître le code ; utilisable une seule fois
    const inv = /^\/api\/invitation\/([\w-]{1,60})\/([A-Z0-9-]{1,20})$/.exec(chemin);
    if(inv){
      const cles = ['i:' + ip(req)]; freiner(cles, 20);
      const e = q('SELECT * FROM entreprises WHERE id=?').get(inv[1]);
      const d = e && q(`SELECT data FROM documents WHERE entreprise=? AND coll='invitations' AND id=? AND supprime=0`).get(e.id, inv[2]);
      if(!d){ echec(cles); throw new Refus(404, 'Code inconnu', 'inconnu'); }
      exigerLicence(e);
      const data = JSON.parse(d.data);
      if(req.method === 'GET') return data.utilise ? { utilise: true } : data;
      if(req.method === 'POST'){
        if(data.utilise) throw new Refus(409, 'Code déjà utilisé', 'utilise');
        base.ecrireDoc(e.id, 'invitations', inv[2], { utilise: true, utiliseLe: new Date().toISOString(), appareil: texte(corps.appareil, 90) });
        return { ok: true };
      }
    }

    const { e, a } = authAppareil(req);
    if(chemin === '/api/pousser' && req.method === 'POST'){
      const reveils = base.pousser(e.id, corps.lot, corps.ops);
      if(reveils) reveils.forEach(reveiller);
      return { ok: true };
    }
    if(chemin === '/api/arrivages/confirmer' && req.method === 'POST'){ base.arrivages.confirmer(e.id, corps).forEach(reveiller); return { ok: true }; }
    if(chemin === '/api/magasins' && req.method === 'GET') return { magasins: base.arrivages.freres(e.id).map(x => x.nom) };
    if(chemin === '/api/changements' && req.method === 'POST'){
      const depuis = corps.depuis;
      if(!depuis || typeof depuis !== 'object' || Object.keys(depuis).length > 30) throw new Refus(400, 'Demande invalide');
      let r = base.changements(e.id, depuis);
      if(!r.n && corps.attendre){
        await attendre(e.id, req, res);
        if(res.destroyed) return;
        authAppareil(req);   // l'accès a pu être retiré pendant l'attente
        r = base.changements(e.id, depuis);
      }
      return { colls: r.colls, reste: r.reste };
    }
    const coll = /^\/api\/collection\/([a-z][a-z0-9_]{0,39})$/.exec(chemin);
    if(coll && req.method === 'GET') return { docs: base.lire(e.id, coll[1]) };
    if(chemin === '/api/deconnexion' && req.method === 'POST'){ q('DELETE FROM appareils WHERE entreprise=? AND id=?').run(e.id, a.id); return { ok: true }; }
    throw new Refus(404, 'Adresse inconnue');
  }

  /* ----- Tableau de bord ----- */
  const SESSION = 12 * 3600e3;
  const cookieJeton = req => (/(?:^|;\s*)kc=([\w-]+)/.exec(req.headers.cookie || '') || [])[1] || '';
  const estAdmin = req => { const j = cookieJeton(req); return !!(j && q('SELECT 1 FROM sessions WHERE jeton=? AND expire>?').get(empreinte(j), Date.now())); };
  const cookie = (req, j, duree) => `kc=${j}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${duree}${proxy && req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  function chiffres(ent){
    const conf = q(`SELECT data FROM documents WHERE entreprise=? AND coll='config' AND id='magasin'`).get(ent.id);
    const c = conf ? JSON.parse(conf.data) : {};
    const n = {}; COLLECTIONS.forEach(k => n[k] = 0);
    let dernier = '', octets = 0;
    q('SELECT coll, SUM(supprime=0) AS n, MAX(modifie) AS m, SUM(length(data)) AS o FROM documents WHERE entreprise=? GROUP BY coll').all(ent.id)
      .forEach(r => { if(r.coll in n) n[r.coll] = r.n; if(COLLECTIONS.includes(r.coll) && r.m > dernier) dernier = r.m; octets += r.o; });
    const d = new Date(), jour = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString(), mois = new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
    // Totaux ramenés en $ (au taux de la vente, sinon au taux du magasin). Une vente en FC sans aucun taux est comptée à part.
    const somme = debut => {
      const r = q(`SELECT COALESCE(SUM(CASE WHEN dev='FC' THEN CASE WHEN taux>0 THEN total/taux ELSE 0 END ELSE total END),0) AS usd, COUNT(*) AS n,
          COALESCE(SUM(dev='FC' AND NOT taux>0),0) AS sansTaux FROM (
          SELECT CAST(json_extract(data,'$.total') AS REAL) AS total, COALESCE(json_extract(data,'$.devise'),?) AS dev,
            CAST(COALESCE(NULLIF(json_extract(data,'$.paye.taux'),0),?) AS REAL) AS taux
          FROM documents WHERE entreprise=? AND coll='ventes' AND supprime=0 AND json_extract(data,'$.date')>=?)`)
        .get(c.devise === 'FC' ? 'FC' : '$', Number(c.taux) || 0, ent.id, debut);
      return { usd: Math.round(r.usd * 100) / 100, n: r.n, sansTaux: r.sansTaux };
    };
    const st = q(`SELECT COALESCE(SUM(MAX(s,0)),0) AS pieces, COALESCE(SUM(s=0),0) AS epuises FROM (
      SELECT CAST(COALESCE(json_extract(data,'$.stock'),0) AS REAL) AS s FROM documents WHERE entreprise=? AND coll='produits' AND supprime=0)`).get(ent.id);
    return { nombres: n, dernier, octets, devise: c.devise === 'FC' ? 'FC' : '$', taux: Number(c.taux) || 0, stock: st, jour: somme(jour), mois: somme(mois) };
  }
  function vue(e){
    const { mdp, ...o } = e;
    return { ...o, licence: etatLicence(e), appareils: q('SELECT COUNT(*) AS n FROM appareils WHERE entreprise=?').get(e.id).n, ...chiffres(e) };
  }
  const trouver = id => { const e = q('SELECT * FROM entreprises WHERE id=?').get(id); if(!e) throw new Refus(404, 'Magasin inconnu'); return e; };
  function lireFiche(c){
    const max = c.max_appareils == null || c.max_appareils === '' ? 0 : Number(c.max_appareils);
    if(!Number.isInteger(max) || max < 0 || max > 10000) throw new Refus(400, 'Nombre d’appareils invalide (0 = illimité)');
    const f = { nom: texte(c.nom, 120), groupe: texte(c.groupe, 120), email: texte(c.email).toLowerCase(), contact: texte(c.contact, 120), tel: texte(c.tel, 60), adresse: texte(c.adresse, 250),
      notes: texte(c.notes, 2000), expire: texte(c.expire, 10), max_appareils: max };
    if(!f.nom) throw new Refus(400, 'Indiquez le nom du magasin');
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) throw new Refus(400, 'E-mail invalide');
    if(f.expire && !/^\d{4}-\d{2}-\d{2}$/.test(f.expire)) throw new Refus(400, 'Date de fin invalide');
    return f;
  }
  const unique = f => { try{ return f(); }catch(e){ if(/UNIQUE/.test(e.message)) throw new Refus(409, 'Cet e-mail est déjà utilisé par un autre magasin'); throw e; } };
  const mdpChoisi = m => { m = m == null ? '' : String(m); if(m && m.length < 8) throw new Refus(400, 'Le mot de passe doit avoir au moins 8 caractères'); return m || motDePasse(); };

  // Fichier au format « sauvegarde Kevmag » : Réglages → Restaurer une sauvegarde
  function exporter(e){
    const conf = (base.lire(e.id, 'config').find(x => x.id === 'magasin')) || {}; delete conf.id;
    const o = { devise: '$', numRecu: 0, ...conf, catsV: 8, remV: 2, recuV: 1, gerantV: 1, nomV: 1, legalV: 1 };
    COLLECTIONS.forEach(c => o[c] = base.lire(e.id, c).sort((x, y) => String(x.date || '').localeCompare(String(y.date || ''))));
    return o;
  }
  const nomFichier = s => s.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'entreprise';

  async function admin(req, res, chemin, corps, url){
    const cles = ['a:' + ip(req)];
    if(chemin === '/admin/api/connexion' && req.method === 'POST'){
      freiner(cles, 6);
      if(!await verifier(corps.motDePasse || '', base.reglage('admin'))){ echec(cles); base.journal('Échec de connexion administrateur'); throw new Refus(401, 'Mot de passe incorrect'); }
      echecs.delete(cles[0]);
      const j = nouveauJeton(); q('INSERT INTO sessions VALUES (?,?)').run(empreinte(j), Date.now() + SESSION);
      res.setHeader('Set-Cookie', cookie(req, j, SESSION / 1000));
      return { ok: true };
    }
    if(!estAdmin(req)) throw new Refus(401, 'Connectez-vous');
    const route = req.method + ' ' + chemin.slice('/admin/api/'.length);

    if(route === 'POST deconnexion'){ q('DELETE FROM sessions WHERE jeton=?').run(empreinte(cookieJeton(req))); res.setHeader('Set-Cookie', cookie(req, '', 0)); return { ok: true }; }
    if(route === 'POST mot-de-passe'){
      freiner(cles, 6);
      if(!await verifier(corps.ancien || '', base.reglage('admin'))){ echec(cles); throw new Refus(400, 'Mot de passe actuel incorrect'); }
      if(String(corps.nouveau || '').length < 10) throw new Refus(400, 'Le nouveau mot de passe doit avoir au moins 10 caractères');
      base.poserReglage('admin', await hacher(String(corps.nouveau)));
      q('DELETE FROM sessions WHERE jeton<>?').run(empreinte(cookieJeton(req)));
      base.journal('Mot de passe administrateur changé'); return { ok: true };
    }
    if(route === 'GET entreprises') return { entreprises: q('SELECT * FROM entreprises ORDER BY nom COLLATE NOCASE').all().map(vue) };
    if(route === 'POST entreprises'){
      const f = lireFiche(corps), m = mdpChoisi(corps.motDePasse), id = 'ent-' + crypto.randomBytes(8).toString('hex'), h = await hacher(m);
      unique(() => base.transaction(() => {
        q('INSERT INTO entreprises (id, nom, groupe, email, mdp, contact, tel, adresse, notes, expire, max_appareils, cree) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, f.nom, f.groupe, f.email, h, f.contact, f.tel, f.adresse, f.notes, f.expire, f.max_appareils, new Date().toISOString());
        // Identité de départ : sinon les reçus du nouveau client porteraient les mentions légales du magasin d'origine
        base.ecrireDoc(id, 'config', 'magasin', { boutique: { nom: f.nom, gerant: f.contact || f.nom, tel: f.tel, whatsapp: f.tel, adresse: f.adresse, lieu: '', slogan: '', email: '', rccm: '', idnat: '', impot: '' } });
      }));
      base.journal('Magasin créé : ' + f.nom, id);
      return { entreprise: vue(trouver(id)), motDePasse: m };
    }
    if(route === 'GET journal') return { journal: q('SELECT j.date, j.texte, e.nom FROM journal j LEFT JOIN entreprises e ON e.id=j.entreprise ORDER BY j.id DESC LIMIT 200').all() };
    if(route === 'GET sauvegardes') return { sauvegardes: listeSauvegardes() };
    if(route === 'POST sauvegardes'){ sauvegarder(); base.journal('Sauvegarde faite à la main'); return { sauvegardes: listeSauvegardes() }; }
    const sv = /^GET sauvegardes\/(central-[\d-]+\.db)$/.exec(route);
    if(sv){
      const f = path.join(dossierSauv, sv[1]); if(!fs.existsSync(f)) throw new Refus(404, 'Sauvegarde introuvable');
      base.journal('Sauvegarde téléchargée : ' + sv[1]);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(f).size, 'Content-Disposition': `attachment; filename="${sv[1]}"`, 'Cache-Control': 'no-store' });
      fs.createReadStream(f).on('error', () => res.destroy()).pipe(res); return;
    }

    const r = /^(\w+) entreprises\/([\w-]+)(?:\/([\w-]+)(?:\/([\w-]+))?)?$/.exec(route);
    if(r){
      const [, methode, id, quoi, sous] = r, e = trouver(id), action = methode + ' ' + (quoi || '');
      if(action === 'GET ') return { entreprise: vue(e), appareils: q('SELECT id, nom, cree, vu FROM appareils WHERE entreprise=? ORDER BY vu DESC').all(id) };
      if(action === 'PUT '){
        const f = lireFiche(corps);
        unique(() => q('UPDATE entreprises SET nom=?, groupe=?, email=?, contact=?, tel=?, adresse=?, notes=?, expire=?, max_appareils=? WHERE id=?').run(f.nom, f.groupe, f.email, f.contact, f.tel, f.adresse, f.notes, f.expire, f.max_appareils, id));
        base.journal('Fiche modifiée', id); return { entreprise: vue(trouver(id)) };
      }
      if(action === 'POST etat'){
        q('UPDATE entreprises SET actif=? WHERE id=?').run(corps.actif ? 1 : 0, id); reveiller(id);
        base.journal(corps.actif ? 'Magasin réactivé' : 'Magasin suspendu', id); return { entreprise: vue(trouver(id)) };
      }
      if(action === 'POST mot-de-passe'){
        const m = mdpChoisi(corps.motDePasse), h = await hacher(m);
        base.transaction(() => { q('UPDATE entreprises SET mdp=? WHERE id=?').run(h, id); q('DELETE FROM appareils WHERE entreprise=?').run(id); });
        reveiller(id); base.journal('Nouveau mot de passe, tous les appareils déconnectés', id); return { motDePasse: m };
      }
      if(action === 'DELETE appareils' && sous){ q('DELETE FROM appareils WHERE entreprise=? AND id=?').run(id, sous); reveiller(id); base.journal('Appareil déconnecté', id); return { ok: true }; }
      if(action === 'GET magasin'){
        const p = k => texte(url.searchParams.get(k)), lire = c => base.lire(id, c), mots = p('q').toLowerCase().split(/\s+/).filter(Boolean);
        const contient = t => { const x = t.toLowerCase(); return mots.every(m => x.includes(m)); };
        if(sous === 'stock') return { produits: magasin.stock(lire) };
        const borne = (s, plus) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? new Date(+m[1], m[2] - 1, +m[3] + plus).toISOString() : ''; };
        const du = borne(p('du'), 0), au = borne(p('au'), 1), dedans = x => (!du || x.date >= du) && (!au || x.date < au);
        const debut = Math.max(0, Math.floor(Number(p('debut'))) || 0), page = l => ({ total: l.length, lignes: l.slice(debut, debut + 100) });
        if(sous === 'mouvements'){
          const l = magasin.mouvements(lire).filter(x => dedans(x) && (!p('pid') || x.pid === p('pid')) && contient([x.nom, x.ref, x.detail].join(' ')));
          const types = {}; l.forEach(x => { const t = types[x.type] = types[x.type] || { entrees: 0, sorties: 0 }; if(x.qte > 0) t.entrees += x.qte; else t.sorties -= x.qte; });
          return { types, ...page(p('type') ? l.filter(x => x.type === p('type')) : l) };
        }
        if(sous === 'ventes'){
          const { devise, taux } = chiffres(e), l = magasin.ventes(lire, devise).filter(x => dedans(x) && contient([x.num, x.client, x.paiement, ...x.lignes.map(i => i.nom)].join(' ')));
          const s = { usd: 0, sansTaux: 0, recu: { '$': 0, FC: 0 }, pieces: 0 };
          l.forEach(v => { const t = v.taux || taux; if(v.devise !== 'FC') s.usd += v.total; else if(t > 0) s.usd += v.total / t; else s.sansTaux++;
            s.recu.$ += v.paye.$; s.recu.FC += v.paye.FC; v.lignes.forEach(i => { if(i.pid) s.pieces += i.qte; }); });
          return { somme: s, ...page(l) };
        }
      }
      if(action === 'GET donnees' && COLLECTIONS.includes(sous)){
        const l = base.lire(id, sous, true).sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')) || String(x.nom || '').localeCompare(String(y.nom || ''), 'fr'));
        const mots = texte(url.searchParams.get('q')).toLowerCase(), f = mots ? l.filter(x => JSON.stringify(x).toLowerCase().includes(mots)) : l;
        const debut = Math.max(0, Math.floor(Number(url.searchParams.get('debut')) || 0));
        return { total: f.length, lignes: f.slice(debut, debut + 100) };
      }
      if(action === 'GET export'){
        base.journal('Données exportées', id);
        res.setHeader('Content-Disposition', `attachment; filename="kevmag-${nomFichier(e.nom)}-${jourLocal(new Date())}.json"`);
        return exporter(e);
      }
      if(action === 'DELETE '){
        if(corps.confirmer !== e.nom) throw new Refus(400, 'Tapez exactement le nom du magasin pour confirmer');
        sauvegarder();
        q('DELETE FROM entreprises WHERE id=?').run(id); reveiller(id);
        base.journal('Magasin supprimé : ' + e.nom); return { ok: true };
      }
    }
    throw new Refus(404, 'Adresse inconnue');
  }

  /* ----- Sauvegardes automatiques : une par jour, les plus vieilles sont effacées ----- */
  const listeSauvegardes = () => fs.readdirSync(dossierSauv).filter(f => /^central-[\d-]+\.db$/.test(f)).sort().reverse()
    .map(nom => { const s = fs.statSync(path.join(dossierSauv, nom)); return { nom, octets: s.size, date: s.mtime.toISOString() }; });
  function sauvegarder(){
    const nom = 'central-' + new Date().toISOString().replace(/\D/g, '-').slice(0, 23) + '.db', tmp = path.join(dossierSauv, nom + '.tmp');
    fs.rmSync(tmp, { force: true }); base.copier(tmp); fs.renameSync(tmp, path.join(dossierSauv, nom));
    listeSauvegardes().slice(garder).forEach(s => fs.rmSync(path.join(dossierSauv, s.nom), { force: true }));
  }
  function entretien(){
    try{
      base.nettoyer(); for(const [k, v] of echecs) if(v.fin < Date.now()) echecs.delete(k);
      const d = listeSauvegardes()[0]; if(!d || Date.now() - Date.parse(d.date) > 23.5 * 3600e3) sauvegarder();
    }catch(e){ console.error('Entretien / sauvegarde :', e); }
  }
  entretien();
  const minuterie = setInterval(entretien, 3600e3);

  /* ----- Aiguillage ----- */
  const serveur = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), chemin = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    try{
      if(chemin.startsWith('/api/')){
        // Les Kevmag sont servis depuis une autre adresse (GitHub Pages) ; l'accès se fait par jeton, jamais par cookie
        res.setHeader('Access-Control-Allow-Origin', '*');
        if(req.method === 'OPTIONS'){ res.writeHead(204, { 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '86400' }); return res.end(); }
        const r = await api(req, res, chemin, req.method === 'POST' ? await lireCorps(req) : {});
        if(r) repondre(req, res, 200, r);
        return;
      }
      if(chemin.startsWith('/admin/api/')){
        if(req.method !== 'GET' && !/^application\/json/.test(req.headers['content-type'] || '')) throw new Refus(415, 'Format refusé');
        const r = await admin(req, res, chemin, req.method === 'GET' ? {} : await lireCorps(req), url);
        if(r) repondre(req, res, 200, r);
        return;
      }
      if(req.method === 'GET' && chemin === '/'){ res.writeHead(302, { Location: '/admin/' }); return res.end(); }
      if(req.method === 'GET' && (chemin === '/admin/' || chemin === '/admin' || chemin === '/admin/admin.js')){
        const js = chemin.endsWith('.js');
        res.writeHead(200, { 'Content-Type': (js ? 'text/javascript' : 'text/html') + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" });
        return res.end(js ? scriptAdmin : pageAdmin);
      }
      throw new Refus(404, 'Page inconnue');
    }catch(e){
      if(!(e instanceof Refus)) console.error(e);
      if(res.headersSent) return res.destroy();
      repondre(req, res, e instanceof Refus ? e.statut : 500, { erreur: e instanceof Refus ? e.message : 'Erreur du serveur', code: e.code && e instanceof Refus ? e.code : '' });
    }
  });
  return { serveur, base, sauvegarder, fermer: () => new Promise(ok => { clearInterval(minuterie); serveur.close(() => { base.fermer(); ok(); }); serveur.closeAllConnections(); }) };
}

if(require.main === module) (async () => {
  const dossier = path.resolve(process.env.DOSSIER || path.join(__dirname, 'donnees'));
  if(process.argv.includes('--nouveau-mot-de-passe')){
    const base = ouvrir(dossier), m = motDePasse(16);
    base.poserReglage('admin', await hacher(m)); base.q('DELETE FROM sessions').run(); base.journal('Mot de passe administrateur réinitialisé'); base.fermer();
    return console.log('Nouveau mot de passe administrateur : ' + m);
  }
  const s = await creerServeur({ dossier, adminMdp: process.env.ADMIN_MOT_DE_PASSE, proxy: process.env.PROXY === '1' });
  const port = Number(process.env.PORT) || 8080;
  s.serveur.listen(port, () => console.log(`Kevmag Central : http://localhost:${port}/admin/   (données : ${dossier})`));
  for(const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.fermer().then(() => process.exit(0)));
})().catch(e => { console.error(e); process.exit(1); });

module.exports = { creerServeur };
