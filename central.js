/* Kevmag – connexion au serveur Kevmag Central (dossier « central/ »).
   Présente les mêmes fonctions que Firebase (celles que Kevmag utilise) : la synchronisation, les codes
   d'installation et la vérification du mot de passe marchent donc de la même façon avec les deux.
   Les envois sont d'abord gardés sur l'appareil, puis envoyés ; chaque lot porte un numéro unique et
   n'est compté qu'une fois par le serveur, même si la réponse se perd (coupure de réseau). */
const Central = (() => {
  const PREFIXE = 'central:', CLE_JETON = 'kevmag-central', CLE_APPAREIL = 'kevmag-appareil', CLE_LOT = 'kevmag-lot-';
  const lire = c => { try{ return JSON.parse(localStorage.getItem(c)); }catch(e){ return null; } };
  let numero = 0;   // commun à toutes les connexions : l'ordre des envois est gardé même après une reconnexion immédiate
  const hasard = () => [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2,'0')).join('');
  const pause = ms => new Promise(ok => setTimeout(ok, ms));
  const FieldValue = { serverTimestamp: () => ({ $maintenant:true }), increment: n => ({ $plus:n }) };
  const Timestamp = { fromMillis: n => n };   // ici, « maj » est le numéro d'ordre donné par le serveur

  function normaliser(u){
    u = String(u||'').trim(); if(!u) return '';
    if(!/^https?:\/\//i.test(u)) u = (/^(localhost|127\.|192\.168\.|10\.)/.test(u) ? 'http://' : 'https://') + u;
    try{ return new URL(u).origin; }catch(e){ return ''; }
  }
  const estCle = k => String(k||'').startsWith(PREFIXE);
  const adresse = config => normaliser(String(config.apiKey).slice(PREFIXE.length));

  async function appeler(config, chemin, { corps, jeton, signal, delai = 60000 } = {}){
    const c = new AbortController(), t = setTimeout(() => c.abort(), delai), stop = () => c.abort();
    if(signal) signal.addEventListener('abort', stop);
    let r, o;
    try{
      r = await fetch(adresse(config) + chemin, { method: corps ? 'POST' : 'GET', cache:'no-store', signal:c.signal, body: corps ? JSON.stringify(corps) : undefined,
        headers: Object.assign({}, corps ? { 'Content-Type':'application/json' } : {}, jeton ? { Authorization:'Bearer ' + jeton } : {}) });
      o = await r.json();
    }catch(e){ throw { code:'reseau', lib:'Serveur injoignable' }; }
    finally{ clearTimeout(t); if(signal) signal.removeEventListener('abort', stop); }
    if(!r.ok) throw { code: o.code || 'http-' + r.status, statut:r.status, lib: o.erreur || 'Erreur du serveur' };
    return o;
  }

  function creerApp(config, invite){
    const compte = () => { const s = lire(CLE_JETON); return s && s.apiKey === config.apiKey && s.jeton ? s : null; };
    const app = { config };
    /* --- Compte --- */
    const auth = {
      get currentUser(){ return compte(); },
      onAuthStateChanged(f){ setTimeout(() => f(compte()), 0); return () => {}; },
      async signInWithEmailAndPassword(email, motDePasse){
        let a = localStorage.getItem(CLE_APPAREIL); if(!a){ a = hasard(); localStorage.setItem(CLE_APPAREIL, a); }
        const ua = navigator.userAgent, nom = (/iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(ua)||['Appareil'])[0] + ' · ' + ((/Edg|OPR|Firefox|Chrome|Safari/.exec(ua)||[''])[0]);
        const r = await appeler(config, '/api/connexion', { corps:{ email, motDePasse, appareil:a, nomAppareil:nom } });
        if(config.projectId && config.projectId !== r.entreprise) throw { code:'autre-compte', lib:'Ce compte appartient à une autre entreprise' };
        config.projectId = r.entreprise;
        localStorage.setItem(CLE_JETON, JSON.stringify({ apiKey:config.apiKey, jeton:r.jeton, entreprise:r.entreprise, nom:r.nom }));
        return { user:compte() };
      },
      async signOut(){
        const s = compte(); arreter();
        // Ce qui n'est pas arrivé au serveur reste sur l'appareil et partira si ce compte est reconnecté
        if(s){ await vider(); await appeler(config, '/api/deconnexion', { corps:{}, jeton:s.jeton, delai:8000 }).catch(() => {}); }
        localStorage.removeItem(CLE_JETON); shim.apps.length = 0;
      }
    };
    const connecte = (chemin, opts) => { const s = compte();
      if(!s) return Promise.reject({ code:'unauthenticated', lib:'Reconnectez cet appareil (mot de passe)' });
      return appeler(config, chemin, { ...opts, jeton:s.jeton }).catch(e => {
        const actuel = compte(); if(e.statut === 401 && actuel && actuel.jeton === s.jeton) localStorage.removeItem(CLE_JETON);
        throw e; }); };

    /* --- Envois gardés sur l'appareil (un lot = une entrée), pour cette entreprise seulement --- */
    let videEnCours = null, generation = 0, erreurEnvoi = null;
    function lots(){
      const l = [];
      for(let i=0; i<localStorage.length; i++){ const cle = localStorage.key(i); if(cle.startsWith(CLE_LOT)){ const v = lire(cle); if(v && v.apiKey === config.apiKey && v.entreprise === config.projectId) l.push({ cle, ...v }); } }
      return l.sort((a,b) => a.cle < b.cle ? -1 : 1);
    }
    function garder(ops){
      const lot = hasard(), cle = CLE_LOT + String(Date.now()).padStart(15,'0') + '-' + String(numero++).padStart(6,'0') + '-' + lot;
      localStorage.setItem(cle, JSON.stringify({ lot, apiKey:config.apiKey, entreprise:config.projectId, ops })); generation++;
      return cle;
    }
    function vider(){   // un seul envoi à la fois, dans l'ordre
      if(!videEnCours) videEnCours = (async () => {
        for(let l; (l = lots()[0]); ){
          try{ await connecte('/api/pousser', { corps:{ lot:l.lot, ops:l.ops } }); }
          catch(e){
            erreurEnvoi = e;
            if(e.statut !== 400 && e.statut !== 413) return;   // réseau, abonnement, mot de passe : on garde le lot et on réessaiera
            refuses.set(l.cle, e);
          }
          localStorage.removeItem(l.cle); generation++;
        }
        erreurEnvoi = null;
      })().finally(() => { videEnCours = null; });
      return videEnCours;
    }
    const refuses = new Map();
    async function envoyer(ops){
      const cle = garder(ops);
      do await vider(); while(localStorage.getItem(cle) && !erreurEnvoi);
      if(refuses.has(cle)){ const e = refuses.get(cle); refuses.delete(cle); throw e; }
    }

    /* --- Réception en direct --- */
    const ecoutes = new Map(), vus = {};
    let tourne = false, attente = null, reveil = null;
    function arreter(){ ecoutes.clear(); if(attente) attente.abort(); if(reveil) reveil(); }
    function abonner(nom, l){
      ecoutes.set(nom, l); l.neuf = true; if(attente) attente.abort(); if(reveil) reveil();
      setTimeout(boucle, 0);
      return () => { if(ecoutes.get(nom) === l) ecoutes.delete(nom); };
    }
    const dormir = ms => Promise.race([pause(ms), new Promise(ok => { reveil = ok; })]).then(() => { reveil = null; });
    async function boucle(){
      if(tourne) return; tourne = true;
      let rates = 0;
      try{
        while(ecoutes.size){
          await vider();
          if(erreurEnvoi){ signaler(erreurEnvoi); if(erreurEnvoi.code === 'unauthenticated') break; await dormir(Math.min(60000, 3000 * 2 ** rates++)); continue; }
          const depuis = {}, g = generation, attendre = ![...ecoutes.values()].some(l => l.neuf);
          ecoutes.forEach((l, nom) => { depuis[nom] = l.depuis; });
          attente = new AbortController(); const s = attente.signal;
          let r;
          try{ r = await connecte('/api/changements', { corps:{ depuis, attendre }, signal:s }); }
          catch(e){ attente = null; if(s.aborted) continue; signaler(e); if(e.code === 'unauthenticated') break; await dormir(Math.min(60000, 3000 * 2 ** rates++)); continue; }
          attente = null; rates = 0;
          if(g !== generation || lots().length) continue;   // un envoi est parti entre-temps : cette réponse est peut-être dépassée
          [...ecoutes].forEach(([nom, l]) => {
            if(!(nom in depuis)) return;
            const docs = (r.colls[nom]||[]).filter(d => d.seq > l.depuis);
            if(docs.length) l.depuis = vus[nom] = docs[docs.length-1].seq;
            l.neuf = false;
            try{ l.recevoir(docs); }catch(e){ console.error(e); }
          });
        }
      } finally { tourne = false; }
    }
    function signaler(e){ const l = [...ecoutes.values()].find(x => x.erreur); if(l) l.erreur(e); }

    /* --- Documents --- */
    const instantane = (id, data) => ({ id, exists:!!data, metadata:{ hasPendingWrites:false }, data: () => { if(!data) return undefined; const o = Object.assign({}, data);
      if(typeof o.utiliseLe === 'string'){ const d = new Date(o.utiliseLe); o.utiliseLe = { toDate: () => d }; } return o; } });
    const docChange = d => ({ type:'modified', doc:{ id:d.id, metadata:{ hasPendingWrites:false }, data: () => Object.assign({}, d.d, { supprime:!!d.supprime, maj:{ toMillis: () => d.seq } }) } });
    const direct = (c, id, d) => navigator.onLine ? envoyer([{ c, id, d }]).then(() => { if(erreurEnvoi) throw erreurEnvoi; }) : Promise.reject({ code:'reseau' });
    const fs = {
      enablePersistence: async () => {},
      magasins: async () => (await connecte('/api/magasins')).magasins,   // autres magasins de la même entreprise
      confirmerArrivage: async corps => { await vider(); if(erreurEnvoi) throw erreurEnvoi; return connecte('/api/arrivages/confirmer', { corps }); },
      etatEnvoi: () => { const n = lots().length; return n ? { n, lib: erreurEnvoi && erreurEnvoi.code !== 'reseau' ? erreurEnvoi.lib : '' } : null; },
      batch(){ const ops = []; return { set(ref, d){ ops.push({ c:ref.c, id:ref.id, d }); }, commit: () => envoyer(ops) }; },
      collection: c => ({
        where: (champ, op, depuis) => ({ onSnapshot: (f, ko) => abonner(c, { depuis, recevoir: docs => f({ docChanges: () => docs.map(docChange) }), erreur:ko }) }),
        get: async () => { const l = (await connecte('/api/collection/' + c)).docs.map(d => instantane(d.id, d)); return { forEach: f => l.forEach(f) }; },
        doc: id => ({ c, id,
          onSnapshot: f => abonner(c, { depuis: vus[c]||0, recevoir: docs => { const d = docs.filter(x => x.id === id).pop(); if(d && !d.supprime) f(instantane(id, d.d)); } }),
          set: d => direct(c, id, d), delete: () => direct(c, id, { supprime:true }),
          // Utilisés par l'installation avec un code (sans compte)
          get: async () => { try{ return instantane(id, await appeler(config, `/api/invitation/${encodeURIComponent(config.projectId)}/${encodeURIComponent(id)}`)); }catch(e){ if(e.statut === 404) return instantane(id, null); throw e; } },
          update: d => appeler(config, `/api/invitation/${encodeURIComponent(config.projectId)}/${encodeURIComponent(id)}`, { corps:{ appareil:d.appareil } })
        })
      })
    };
    app.auth = () => auth; app.firestore = () => fs; app.delete = async () => { arreter(); };
    if(!invite) shim.apps[0] = app;
    return app;
  }
  const shim = { central:true, apps:[], initializeApp:(config, nom) => creerApp(config, !!nom), auth: () => shim.apps[0].auth(), firestore: () => shim.apps[0].firestore() };
  shim.firestore.FieldValue = FieldValue; shim.firestore.Timestamp = Timestamp;
  return { estCle, normaliser, cle: u => PREFIXE + u, adresse, firebase:shim };
})();
