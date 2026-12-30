// Kevmag Central – base de données (SQLite, un seul fichier).
// Chaque ligne porte l'identifiant de son entreprise : toutes les lectures et écritures passent par cet identifiant.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const NOM_COLL = /^[a-z][a-z0-9_]{0,39}$/;
class Refus extends Error { constructor(statut, message, code){ super(message); this.statut = statut; this.code = code || ''; } }

function ouvrir(dossier){
  fs.mkdirSync(dossier, { recursive: true });
  const db = new DatabaseSync(path.join(dossier, 'central.db'));
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entreprises (
      id TEXT PRIMARY KEY, nom TEXT NOT NULL, email TEXT NOT NULL UNIQUE, mdp TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '', tel TEXT NOT NULL DEFAULT '', adresse TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      actif INTEGER NOT NULL DEFAULT 1, expire TEXT NOT NULL DEFAULT '', max_appareils INTEGER NOT NULL DEFAULT 0, cree TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS appareils (
      id TEXT NOT NULL, entreprise TEXT NOT NULL REFERENCES entreprises(id) ON DELETE CASCADE,
      nom TEXT NOT NULL DEFAULT '', jeton TEXT NOT NULL UNIQUE, cree TEXT NOT NULL, vu TEXT NOT NULL, PRIMARY KEY (entreprise, id));
    CREATE TABLE IF NOT EXISTS documents (
      entreprise TEXT NOT NULL REFERENCES entreprises(id) ON DELETE CASCADE, coll TEXT NOT NULL, id TEXT NOT NULL,
      data TEXT NOT NULL, supprime INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL, modifie TEXT NOT NULL,
      PRIMARY KEY (entreprise, coll, id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS documents_seq ON documents (entreprise, coll, seq);
    CREATE TABLE IF NOT EXISTS lots (entreprise TEXT NOT NULL REFERENCES entreprises(id) ON DELETE CASCADE, id TEXT NOT NULL, cree TEXT NOT NULL, PRIMARY KEY (entreprise, id));
    CREATE TABLE IF NOT EXISTS sessions (jeton TEXT PRIMARY KEY, expire INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY, date TEXT NOT NULL, entreprise TEXT NOT NULL DEFAULT '', texte TEXT NOT NULL);
  `);
  // Colonne ajoutée après la première version
  if(!db.prepare('PRAGMA table_info(entreprises)').all().some(c => c.name === 'groupe')) db.exec("ALTER TABLE entreprises ADD COLUMN groupe TEXT NOT NULL DEFAULT ''");
  const cache = new Map();
  const q = sql => { let s = cache.get(sql); if(!s) cache.set(sql, s = db.prepare(sql)); return s; };
  const transaction = f => { db.exec('BEGIN IMMEDIATE'); try{ const r = f(); db.exec('COMMIT'); return r; }catch(e){ db.exec('ROLLBACK'); throw e; } };

  // Numéro d'ordre toujours croissant. Il suit l'horloge : après la restauration d'une vieille sauvegarde,
  // les nouveaux changements restent plus grands que ceux déjà vus par les appareils.
  let dernier = q('SELECT COALESCE(MAX(seq),0) AS m FROM documents').get().m;
  const suivant = () => (dernier = Math.max(dernier + 1, Date.now()));

  function ecrireDoc(ent, coll, id, changements){
    const ancien = q('SELECT data FROM documents WHERE entreprise=? AND coll=? AND id=?').get(ent, coll, id);
    const data = ancien ? JSON.parse(ancien.data) : {};
    let supprime = 0;
    for(const [k, v] of Object.entries(changements)){
      if(k === 'supprime'){ supprime = v ? 1 : 0; continue; }
      if(k === 'maj' || k === 'id' || k === '__proto__') continue;
      if(v && typeof v === 'object' && '$plus' in v){   // stock envoyé en « +/- différence »
        if(!Number.isFinite(v.$plus)) throw new Refus(400, 'Différence invalide');
        data[k] = (Number(data[k]) || 0) + v.$plus;
      } else if(v && typeof v === 'object' && v.$maintenant) data[k] = new Date().toISOString();
      else data[k] = v;
    }
    q(`INSERT INTO documents (entreprise, coll, id, data, supprime, seq, modifie) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT (entreprise, coll, id) DO UPDATE SET data=excluded.data, supprime=excluded.supprime, seq=excluded.seq, modifie=excluded.modifie`)
      .run(ent, coll, id, JSON.stringify(data), supprime, suivant(), new Date().toISOString());
  }

  const base = {
    db, q, transaction, ecrireDoc,
    journal(texte, ent){ q('INSERT INTO journal (date, entreprise, texte) VALUES (?,?,?)').run(new Date().toISOString(), ent || '', texte); },
    reglage(cle){ const r = q('SELECT valeur FROM reglages WHERE cle=?').get(cle); return r ? r.valeur : null; },
    poserReglage(cle, v){ q('INSERT INTO reglages VALUES (?,?) ON CONFLICT (cle) DO UPDATE SET valeur=excluded.valeur').run(cle, v); },

    // Un lot est appliqué en entier ou pas du tout, et une seule fois même si l'appareil le renvoie (coupure de réseau).
    pousser(ent, lot, ops){
      if(typeof lot !== 'string' || !lot || lot.length > 80) throw new Refus(400, 'Lot sans identifiant');
      if(!Array.isArray(ops) || ops.length > 500) throw new Refus(400, 'Lot invalide');
      for(const o of ops) if(!o || !NOM_COLL.test(o.c) || typeof o.id !== 'string' || !o.id || o.id.length > 200 || !o.d || typeof o.d !== 'object' || Array.isArray(o.d)) throw new Refus(400, 'Document invalide');
      if(ops.some(o => o.c === 'arrivages')) throw new Refus(400, 'Les arrivages sont gérés par le serveur');
      return transaction(() => {
        if(q('SELECT 1 FROM lots WHERE entreprise=? AND id=?').get(ent, lot)) return null;
        q('INSERT INTO lots VALUES (?,?,?)').run(ent, lot, new Date().toISOString());
        for(const o of ops) ecrireDoc(ent, o.c, o.id, o.d);
        const reveils = new Set([ent]);   // magasins à prévenir
        for(const o of ops) if(o.c === 'transferts') base.arrivages.suivre(ent, o.id, reveils);
        return reveils;
      });
    },
    changements(ent, depuis, limite = 1000){
      const colls = {}; let reste = false, n = 0;
      for(const [c, s] of Object.entries(depuis)){
        if(!NOM_COLL.test(c) || !Number.isFinite(s)) throw new Refus(400, 'Demande invalide');
        const l = q('SELECT id, data, supprime, seq FROM documents WHERE entreprise=? AND coll=? AND seq>? ORDER BY seq LIMIT ?').all(ent, c, s, limite);
        if(l.length === limite) reste = true;
        if(l.length){ n += l.length; colls[c] = l.map(r => r.supprime ? { id: r.id, seq: r.seq, supprime: true } : { id: r.id, seq: r.seq, d: JSON.parse(r.data) }); }
      }
      return { colls, reste, n };
    },
    lire(ent, coll, avecSupprimes){
      return q(`SELECT id, data, supprime, modifie FROM documents WHERE entreprise=? AND coll=? AND supprime<=?`).all(ent, coll, avecSupprimes ? 1 : 0)
        .map(r => ({ ...JSON.parse(r.data), id: r.id, ...(avecSupprimes ? { supprime: !!r.supprime, modifie: r.modifie } : {}) }));
    },
    // Copie complète et cohérente de la base, même pendant que des magasins envoient des données
    copier(fichier){ db.prepare('VACUUM INTO ?').run(fichier); },
    nettoyer(){
      // Un lot renvoyé après ce délai serait compté deux fois : on garde plus d'un an, bien au-delà d'une coupure réelle
      q('DELETE FROM lots WHERE cree < ?').run(new Date(Date.now() - 400 * 864e5).toISOString());
      q('DELETE FROM sessions WHERE expire < ?').run(Date.now());
      q('DELETE FROM journal WHERE id < (SELECT MAX(id) FROM journal) - 5000').run();
    },
    fermer(){ cache.clear(); db.close(); },
  };
  base.arrivages = require('./arrivages.js')(base, Refus);
  return base;
}

const scrypt = (m, sel) => new Promise((ok, ko) => crypto.scrypt(m, sel, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? ko(e) : ok(k)));
async function hacher(mdp){ const sel = crypto.randomBytes(16); return sel.toString('hex') + ':' + (await scrypt(mdp, sel)).toString('hex'); }
async function verifier(mdp, stocke){
  const [s, h] = String(stocke || '00:' + '0'.repeat(64)).split(':');   // même durée si le compte n'existe pas
  const k = await scrypt(String(mdp), Buffer.from(s, 'hex'));
  return !!stocke && crypto.timingSafeEqual(k, Buffer.from(h, 'hex'));
}
const empreinte = jeton => crypto.createHash('sha256').update(String(jeton)).digest('hex');
const nouveauJeton = () => crypto.randomBytes(32).toString('base64url');
function motDePasse(n = 12){ const A = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for(let i = 0; i < n; i++) s += A[crypto.randomInt(A.length)]; return s; }

module.exports = { ouvrir, hacher, verifier, empreinte, nouveauJeton, motDePasse, Refus, NOM_COLL };
